//! PDF output: one page per sheet at true paper size, vector strokes with
//! line styles and weights, text in an embedded subset of the bundled font
//! (searchable through a ToUnicode map), and drawing layers as optional
//! content groups.

use std::collections::BTreeMap;

use pdf_writer::types::{
    CidFontType, FontFlags, LineCapStyle, LineJoinStyle, SystemInfo, UnicodeCmap,
};
use pdf_writer::{Content, Filter, Finish, Name, Pdf, Rect, Ref, Str, TextStr};

use crate::graphics::{Graphics, LineStyle, P2, Prim};
use crate::image::{Image, Pixels};
use crate::standard::Standard;
use crate::text::FONT;

const PT: f64 = 72.0 / 25.4;

/// Output options.
#[derive(Debug, Clone, Default)]
pub struct PdfOptions {
    /// Draw everything black, ignoring colours.
    pub monochrome: bool,
    /// Document title.
    pub title: Option<String>,
}

/// A page: its drawing and, for 3D PDF, a 3D annotation and view links.
#[derive(Debug, Clone, Default)]
pub struct Page {
    pub graphics: Graphics,
    /// Raster images under the drawing: sheet mm `x0, y0, x1, y1`.
    pub images: Vec<([f64; 4], Image)>,
    pub model: Option<Annot3d>,
    /// Areas that switch the 3D annotation to a view (index into its views).
    pub view_links: Vec<([f64; 4], usize)>,
}

/// 3D content on a page (ISO 32000-1, 13.6): U3D artwork with named views.
#[derive(Debug, Clone, Default)]
pub struct Annot3d {
    /// Where it sits, sheet mm: x0, y0, x1, y1.
    pub rect: [f64; 4],
    pub u3d: Vec<u8>,
    pub views: Vec<View3dPdf>,
    /// Drawn when the 3D content isn't active or can't be shown: in the
    /// annotation's own millimetres, origin at its bottom-left.
    pub poster: Graphics,
    /// A picture of the initial view under the poster drawing, fitted to
    /// the annotation and centred.
    pub poster_image: Option<Image>,
    /// Shown in the reader's interface.
    pub name: String,
}

/// A named 3D view: an orthographic camera and which nodes it shows.
#[derive(Debug, Clone, Default)]
pub struct View3dPdf {
    pub name: String,
    pub position: [f64; 3],
    pub target: [f64; 3],
    pub up: [f64; 3],
    /// Visible height at the target, mm.
    pub height: f64,
    /// Node names and whether this view shows them.
    pub nodes: Vec<(String, bool)>,
}

impl View3dPdf {
    /// The camera-to-world matrix: rows are the camera's x (right), y (up)
    /// and z (looking direction) axes in world space, then its position
    /// (13.6.5).
    pub fn c2w(&self) -> [f64; 12] {
        let sub = |a: [f64; 3], b: [f64; 3]| [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
        let cross = |a: [f64; 3], b: [f64; 3]| {
            [
                a[1] * b[2] - a[2] * b[1],
                a[2] * b[0] - a[0] * b[2],
                a[0] * b[1] - a[1] * b[0],
            ]
        };
        let norm = |a: [f64; 3]| {
            let l = (a[0] * a[0] + a[1] * a[1] + a[2] * a[2]).sqrt();
            if l < 1e-12 {
                a
            } else {
                [a[0] / l, a[1] / l, a[2] / l]
            }
        };
        let z = norm(sub(self.target, self.position));
        let x = norm(cross(z, self.up));
        let y = cross(x, z);
        let p = self.position;
        [
            x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2], p[0], p[1], p[2],
        ]
    }

    /// Distance from the camera to the center of orbit.
    pub fn orbit(&self) -> f64 {
        let d = [
            self.target[0] - self.position[0],
            self.target[1] - self.position[1],
            self.target[2] - self.position[2],
        ];
        (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt()
    }
}

/// A file carried inside the PDF, e.g. the model as STEP.
#[derive(Debug, Clone)]
pub struct Attachment {
    pub name: String,
    pub data: Vec<u8>,
    pub mime: String,
    pub description: String,
}

fn deflate(data: &[u8]) -> Vec<u8> {
    miniz_oxide::deflate::compress_to_vec_zlib(data, 6)
}

/// Write sheets as a PDF document.
pub fn write(
    sheets: &[Graphics],
    standard: &Standard,
    options: &PdfOptions,
) -> Result<Vec<u8>, String> {
    let pages: Vec<Page> = sheets
        .iter()
        .map(|g| Page {
            graphics: g.clone(),
            ..Default::default()
        })
        .collect();
    write_pages(&pages, &[], standard, options)
}

/// Write pages, with any 3D content and attachments, as a PDF document.
pub fn write_pages(
    pages_in: &[Page],
    attachments: &[Attachment],
    standard: &Standard,
    options: &PdfOptions,
) -> Result<Vec<u8>, String> {
    if pages_in.is_empty() {
        return Err("nothing to write: the drawing has no sheets".into());
    }
    let sheets: Vec<&Graphics> = pages_in
        .iter()
        .flat_map(|p| std::iter::once(&p.graphics).chain(p.model.as_ref().map(|m| &m.poster)))
        .collect();
    let face = ttf_parser::Face::parse(FONT, 0).map_err(|e| format!("font: {e}"))?;
    let units = f64::from(face.units_per_em());

    // Glyphs used anywhere, so one subset serves every page.
    let mut remapper = subsetter::GlyphRemapper::new();
    let mut to_unicode: BTreeMap<u16, char> = BTreeMap::new();
    for g in &sheets {
        for i in &g.items {
            if let Prim::Text { text, .. } = &i.prim {
                for c in text.chars() {
                    if let Some(gid) = face.glyph_index(c) {
                        let new = remapper.remap(gid.0);
                        to_unicode.entry(new).or_insert(c);
                    }
                }
            }
        }
    }

    let mut next = 1;
    let mut alloc = || {
        let r = Ref::new(next);
        next += 1;
        r
    };
    let catalog = alloc();
    let tree = alloc();
    let info = alloc();
    let font = alloc();
    let cid = alloc();
    let descriptor = alloc();
    let cmap = alloc();
    let file = alloc();

    let mut layer_names: Vec<String> = Vec::new();
    for g in &sheets {
        for l in g.layers() {
            if !layer_names.iter().any(|n| n == l) {
                layer_names.push(l.to_string());
            }
        }
    }
    let layers: Vec<(String, Ref)> = layer_names.into_iter().map(|n| (n, alloc())).collect();
    let pages: Vec<(Ref, Ref)> = pages_in.iter().map(|_| (alloc(), alloc())).collect();
    // Per page: (annotation, 3D stream, poster form, link annotations).
    type Extra = (Ref, Ref, Ref, Vec<Ref>);
    let extras: Vec<Option<Extra>> = pages_in
        .iter()
        .map(|p| {
            p.model.as_ref().map(|_| {
                (
                    alloc(),
                    alloc(),
                    alloc(),
                    p.view_links.iter().map(|_| alloc()).collect(),
                )
            })
        })
        .collect();
    let files: Vec<(Ref, Ref)> = attachments.iter().map(|_| (alloc(), alloc())).collect();
    // Image XObjects with their soft masks: each page's, then its poster's.
    let mut image_refs = |i: &Image| {
        let alpha = matches!(i.pixels, Pixels::Rgb { alpha: Some(_), .. });
        (alloc(), alpha.then(&mut alloc))
    };
    let page_images: Vec<Vec<(Ref, Option<Ref>)>> = pages_in
        .iter()
        .map(|p| p.images.iter().map(|(_, i)| image_refs(i)).collect())
        .collect();
    let poster_images: Vec<Option<(Ref, Option<Ref>)>> = pages_in
        .iter()
        .map(|p| {
            p.model
                .as_ref()
                .and_then(|m| m.poster_image.as_ref())
                .map(&mut image_refs)
        })
        .collect();

    let mut pdf = Pdf::new();
    {
        let mut cat = pdf.catalog(catalog);
        cat.pages(tree);
        let mut oc = cat.insert(Name(b"OCProperties")).dict();
        oc.insert(Name(b"OCGs"))
            .array()
            .items(layers.iter().map(|(_, r)| *r));
        let mut d = oc.insert(Name(b"D")).dict();
        d.insert(Name(b"Order"))
            .array()
            .items(layers.iter().map(|(_, r)| *r));
        d.finish();
        oc.finish();
        if !attachments.is_empty() {
            let mut names = cat.insert(Name(b"Names")).dict();
            let mut ef = names.insert(Name(b"EmbeddedFiles")).dict();
            let mut list = ef.insert(Name(b"Names")).array();
            for (a, (spec, _)) in attachments.iter().zip(&files) {
                list.item(TextStr(&a.name));
                list.item(*spec);
            }
            list.finish();
            ef.finish();
            names.finish();
            cat.insert(Name(b"AF"))
                .array()
                .items(files.iter().map(|(spec, _)| *spec));
        }
    }
    pdf.pages(tree)
        .kids(pages.iter().map(|(p, _)| *p))
        .count(pages.len() as i32);
    {
        let mut di = pdf.document_info(info);
        di.producer(TextStr("OpenForge"));
        if let Some(t) = &options.title {
            di.title(TextStr(t));
        }
    }
    for (name, r) in &layers {
        let mut d = pdf.indirect(*r).dict();
        d.pair(Name(b"Type"), Name(b"OCG"));
        d.pair(Name(b"Name"), TextStr(name));
    }

    // The font: Type0 with Identity-H over the subset's glyph IDs.
    let base = Name(b"OFAAAA+DejaVuSansCondensed");
    pdf.type0_font(font)
        .base_font(base)
        .encoding_predefined(Name(b"Identity-H"))
        .descendant_font(cid)
        .to_unicode(cmap);
    let system = SystemInfo {
        registry: Str(b"Adobe"),
        ordering: Str(b"Identity"),
        supplement: 0,
    };
    {
        let mut c = pdf.cid_font(cid);
        c.subtype(CidFontType::Type2)
            .base_font(base)
            .system_info(system)
            .font_descriptor(descriptor)
            .default_width(0.0)
            .cid_to_gid_map_predefined(Name(b"Identity"));
        let mut widths = c.widths();
        for (&new, &ch) in &to_unicode {
            let w = face
                .glyph_index(ch)
                .and_then(|g| face.glyph_hor_advance(g))
                .map(f64::from)
                .unwrap_or(0.0);
            widths.consecutive(new, [(w * 1000.0 / units) as f32]);
        }
    }
    let scale = 1000.0 / units;
    let bbox = face.global_bounding_box();
    pdf.font_descriptor(descriptor)
        .name(base)
        .flags(FontFlags::NON_SYMBOLIC)
        .bbox(Rect::new(
            (f64::from(bbox.x_min) * scale) as f32,
            (f64::from(bbox.y_min) * scale) as f32,
            (f64::from(bbox.x_max) * scale) as f32,
            (f64::from(bbox.y_max) * scale) as f32,
        ))
        .italic_angle(0.0)
        .ascent((f64::from(face.ascender()) * scale) as f32)
        .descent((f64::from(face.descender()) * scale) as f32)
        .cap_height((f64::from(face.capital_height().unwrap_or(1493)) * scale) as f32)
        .stem_v(80.0)
        .font_file2(file);
    let mut uc = UnicodeCmap::new(Name(b"Custom"), system);
    for (&g, &c) in &to_unicode {
        uc.pair(g, c);
    }
    pdf.cmap(cmap, &uc.finish());
    let sub = subsetter::subset(FONT, 0, &remapper).map_err(|e| format!("font subset: {e}"))?;
    pdf.stream(file, &deflate(&sub)).filter(Filter::FlateDecode);

    for (a, (spec, file)) in attachments.iter().zip(&files) {
        let mut f = pdf.embedded_file(*file, &a.data);
        f.subtype(Name(a.mime.replace('/', "#2F").as_bytes()));
        f.finish();
        let mut sp = pdf.file_spec(*spec);
        sp.path(Str(a.name.as_bytes()));
        sp.unic_file(TextStr(&a.name));
        sp.description(TextStr(&a.description));
        sp.insert(Name(b"EF"))
            .dict()
            .pair(Name(b"F"), *file)
            .pair(Name(b"UF"), *file);
        sp.pair(Name(b"AFRelationship"), Name(b"Supplement"));
    }

    for (((page_in, (page, content)), extra), (images, poster_image)) in pages_in
        .iter()
        .zip(&pages)
        .zip(&extras)
        .zip(page_images.iter().zip(&poster_images))
    {
        let g = &page_in.graphics;
        for ((_, img), (r, mask)) in page_in.images.iter().zip(images) {
            write_image(&mut pdf, *r, *mask, img);
        }
        let mut p = pdf.page(*page);
        p.media_box(Rect::new(
            0.0,
            0.0,
            (g.width * PT) as f32,
            (g.height * PT) as f32,
        ));
        p.parent(tree);
        p.contents(*content);
        if let Some((annot, _, _, links)) = extra {
            p.annotations(std::iter::once(*annot).chain(links.iter().copied()));
        }
        let mut res = p.resources();
        res.fonts().pair(Name(b"F1"), font);
        let mut props = res.insert(Name(b"Properties")).dict();
        for (i, (_, r)) in layers.iter().enumerate() {
            props.pair(Name(format!("L{i}").as_bytes()), *r);
        }
        props.finish();
        if !images.is_empty() {
            let mut xo = res.x_objects();
            for (i, (r, _)) in images.iter().enumerate() {
                xo.pair(Name(format!("Im{i}").as_bytes()), *r);
            }
        }
        res.finish();
        p.finish();

        let placed: Vec<([f64; 4], &Image)> =
            page_in.images.iter().map(|(rect, i)| (*rect, i)).collect();
        let mut data = image_content(&placed);
        data.extend(page_content(
            g, standard, options, &layers, &face, &remapper,
        ));
        pdf.stream(*content, &deflate(&data))
            .filter(Filter::FlateDecode);

        let (Some(m), Some((annot, stream, poster, links))) = (&page_in.model, extra) else {
            continue;
        };
        let mm = |v: f64| (v * PT) as f32;
        let [x0, y0, x1, y1] = m.rect;
        let (w_pt, h_pt) = (mm(x1 - x0), mm(y1 - y0));
        // The poster: a picture of the first view under the region's own
        // drawing, as a form.
        let mut poster_data = Vec::new();
        if let (Some(img), Some((r, mask))) = (&m.poster_image, poster_image) {
            write_image(&mut pdf, *r, *mask, img);
            let (w, h) = (x1 - x0, y1 - y0);
            let k = (w / img.aspect()).min(h);
            let (iw, ih) = (k * img.aspect(), k);
            let (ix, iy) = ((w - iw) / 2.0, (h - ih) / 2.0);
            poster_data = image_content(&[([ix, iy, ix + iw, iy + ih], img)]);
        }
        poster_data.extend(page_content(
            &m.poster, standard, options, &layers, &face, &remapper,
        ));
        {
            let packed = deflate(&poster_data);
            let mut f = pdf.form_xobject(*poster, &packed);
            f.filter(Filter::FlateDecode);
            f.bbox(Rect::new(0.0, 0.0, w_pt, h_pt));
            let mut res = f.resources();
            res.fonts().pair(Name(b"F1"), font);
            let mut props = res.insert(Name(b"Properties")).dict();
            for (i, (_, r)) in layers.iter().enumerate() {
                props.pair(Name(format!("L{i}").as_bytes()), *r);
            }
            props.finish();
            if let Some((r, _)) = poster_image {
                res.x_objects().pair(Name(b"Im0"), *r);
            }
        }
        // The artwork and its views.
        let artwork = deflate(&m.u3d);
        {
            let mut st = pdf.stream(*stream, &artwork);
            st.filter(Filter::FlateDecode);
            st.pair(Name(b"Type"), Name(b"3D"));
            st.pair(Name(b"Subtype"), Name(b"U3D"));
            st.pair(Name(b"DV"), 0);
            let mut va = st.insert(Name(b"VA")).array();
            for v in &m.views {
                let mut d = va.push().dict();
                d.pair(Name(b"Type"), Name(b"3DView"));
                d.pair(Name(b"XN"), TextStr(&v.name));
                d.pair(Name(b"IN"), TextStr(&v.name));
                d.pair(Name(b"MS"), Name(b"M"));
                d.insert(Name(b"C2W"))
                    .array()
                    .items(v.c2w().iter().map(|x| *x as f32));
                d.pair(Name(b"CO"), v.orbit() as f32);
                {
                    let mut pr = d.insert(Name(b"P")).dict();
                    pr.pair(Name(b"Subtype"), Name(b"O"));
                    // Camera millimetres to annotation points, fitting the
                    // view's height to the annotation's.
                    pr.pair(Name(b"OS"), (h_pt as f64 / v.height.max(1e-6)) as f32);
                    pr.pair(Name(b"OB"), Name(b"Absolute"));
                }
                {
                    let mut bg = d.insert(Name(b"BG")).dict();
                    bg.pair(Name(b"Type"), Name(b"3DBG"));
                    bg.pair(Name(b"Subtype"), Name(b"SC"));
                    bg.insert(Name(b"C")).array().items([1.0f32, 1.0, 1.0]);
                }
                {
                    let mut ls = d.insert(Name(b"LS")).dict();
                    ls.pair(Name(b"Type"), Name(b"3DLightingScheme"));
                    ls.pair(Name(b"Subtype"), Name(b"CAD"));
                }
                if !v.nodes.is_empty() {
                    d.pair(Name(b"NR"), true);
                    let mut na = d.insert(Name(b"NA")).array();
                    for (node, shown) in &v.nodes {
                        let mut nd = na.push().dict();
                        nd.pair(Name(b"Type"), Name(b"3DNode"));
                        nd.pair(Name(b"N"), TextStr(node));
                        nd.pair(Name(b"V"), *shown);
                    }
                }
            }
        }
        {
            let mut a = pdf.indirect(*annot).dict();
            a.pair(Name(b"Type"), Name(b"Annot"));
            a.pair(Name(b"Subtype"), Name(b"3D"));
            a.insert(Name(b"Rect"))
                .array()
                .items([mm(x0), mm(y0), mm(x1), mm(y1)]);
            a.pair(Name(b"Contents"), TextStr(&m.name));
            a.pair(Name(b"NM"), TextStr(&m.name));
            // Printable.
            a.pair(Name(b"F"), 4);
            a.pair(Name(b"P"), *page);
            a.pair(Name(b"3DD"), *stream);
            if !m.views.is_empty() {
                let mut dv = a.insert(Name(b"3DV")).dict();
                dv.pair(Name(b"Type"), Name(b"3DView"));
                dv.pair(Name(b"XN"), TextStr(&m.views[0].name));
                dv.pair(Name(b"MS"), Name(b"M"));
                dv.insert(Name(b"C2W"))
                    .array()
                    .items(m.views[0].c2w().iter().map(|x| *x as f32));
                dv.pair(Name(b"CO"), m.views[0].orbit() as f32);
                let mut pr = dv.insert(Name(b"P")).dict();
                pr.pair(Name(b"Subtype"), Name(b"O"));
                pr.pair(
                    Name(b"OS"),
                    (h_pt as f64 / m.views[0].height.max(1e-6)) as f32,
                );
                pr.pair(Name(b"OB"), Name(b"Absolute"));
            }
            {
                // Active when the page opens, with the toolbar and the
                // model tree.
                let mut act = a.insert(Name(b"3DA")).dict();
                act.pair(Name(b"A"), Name(b"PO"));
                act.pair(Name(b"D"), Name(b"PC"));
                act.pair(Name(b"TB"), true);
                act.pair(Name(b"NP"), true);
            }
            a.insert(Name(b"AP")).dict().pair(Name(b"N"), *poster);
        }
        for ((rect, view), link) in page_in.view_links.iter().zip(links) {
            let mut a = pdf.indirect(*link).dict();
            a.pair(Name(b"Type"), Name(b"Annot"));
            a.pair(Name(b"Subtype"), Name(b"Link"));
            a.insert(Name(b"Rect")).array().items(rect.map(mm));
            a.insert(Name(b"Border")).array().items([0, 0, 0]);
            let mut act = a.insert(Name(b"A")).dict();
            act.pair(Name(b"S"), Name(b"GoTo3DView"));
            act.pair(Name(b"TA"), *annot);
            act.pair(Name(b"V"), *view as i32);
        }
    }
    Ok(pdf.finish())
}

/// An image XObject, with its alpha as a soft mask.
fn write_image(pdf: &mut Pdf, r: Ref, mask: Option<Ref>, img: &Image) {
    let (w, h) = (img.width as i32, img.height as i32);
    match &img.pixels {
        Pixels::Jpeg { data, components } => {
            let mut x = pdf.image_xobject(r, data);
            x.filter(Filter::DctDecode);
            x.width(w);
            x.height(h);
            x.bits_per_component(8);
            match components {
                1 => x.color_space().device_gray(),
                4 => x.color_space().device_cmyk(),
                _ => x.color_space().device_rgb(),
            }
        }
        Pixels::Rgb { rgb, alpha } => {
            let data = deflate(rgb);
            let mut x = pdf.image_xobject(r, &data);
            x.filter(Filter::FlateDecode);
            x.width(w);
            x.height(h);
            x.bits_per_component(8);
            x.color_space().device_rgb();
            if let Some(m) = mask {
                x.s_mask(m);
            }
            x.finish();
            if let (Some(m), Some(a)) = (mask, alpha) {
                let data = deflate(a);
                let mut s = pdf.image_xobject(m, &data);
                s.filter(Filter::FlateDecode);
                s.width(w);
                s.height(h);
                s.bits_per_component(8);
                s.color_space().device_gray();
            }
        }
    }
}

/// Draw images named `Im0`, `Im1`, ... into rectangles given in mm.
fn image_content(images: &[([f64; 4], &Image)]) -> Vec<u8> {
    let mut c = Content::new();
    for (i, ([x0, y0, x1, y1], _)) in images.iter().enumerate() {
        c.save_state();
        c.transform([
            ((x1 - x0) * PT) as f32,
            0.0,
            0.0,
            ((y1 - y0) * PT) as f32,
            (x0 * PT) as f32,
            (y0 * PT) as f32,
        ]);
        c.x_object(Name(format!("Im{i}").as_bytes()));
        c.restore_state();
    }
    c.finish().into_vec()
}

fn page_content(
    g: &Graphics,
    standard: &Standard,
    options: &PdfOptions,
    layers: &[(String, Ref)],
    face: &ttf_parser::Face,
    remapper: &subsetter::GlyphRemapper,
) -> Vec<u8> {
    let mut c = Content::new();
    // Work in millimetres.
    c.transform([PT as f32, 0.0, 0.0, PT as f32, 0.0, 0.0]);
    c.set_line_cap(LineCapStyle::RoundCap);
    c.set_line_join(LineJoinStyle::RoundJoin);
    let mut layer: Option<&str> = None;
    let mut pen_state: Option<([u8; 3], u64, LineStyle)> = None;
    for item in &g.items {
        if layer != Some(item.layer.as_str()) {
            if layer.is_some() {
                c.end_marked_content();
            }
            let i = layers
                .iter()
                .position(|(n, _)| *n == item.layer)
                .unwrap_or(0);
            c.begin_marked_content_with_properties(Name(b"OC"))
                .properties_named(Name(format!("L{i}").as_bytes()));
            layer = Some(&item.layer);
        }
        let [r, gr, b] = if !options.monochrome {
            item.pen.color
        } else if matches!(item.prim, Prim::Fill { .. }) {
            // Fills keep their lightness so shading stays readable.
            let [r, g, b] = item.pen.color;
            let l = (0.299 * f64::from(r) + 0.587 * f64::from(g) + 0.114 * f64::from(b)) as u8;
            [l, l, l]
        } else {
            [0, 0, 0]
        };
        // Graphics state only when it changes: shaded posters are many
        // fills in a few colours.
        let state = ([r, gr, b], item.pen.weight.to_bits(), item.pen.style);
        if pen_state != Some(state) {
            let rgb = |v: u8| f32::from(v) / 255.0;
            c.set_stroke_rgb(rgb(r), rgb(gr), rgb(b));
            c.set_fill_rgb(rgb(r), rgb(gr), rgb(b));
            c.set_line_width(item.pen.weight as f32);
            let dashes = standard.dashes(item.pen.style);
            if item.pen.style == LineStyle::Continuous {
                c.set_dash_pattern([], 0.0);
            } else {
                // Dash lengths are for a 0.25 mm line; scale with the weight.
                let k = (item.pen.weight / 0.25).max(0.5);
                c.set_dash_pattern(dashes.iter().map(|d| (d * k) as f32), 0.0);
            }
            pen_state = Some(state);
        }
        match &item.prim {
            Prim::Line { a, b } => {
                c.move_to(a[0] as f32, a[1] as f32);
                c.line_to(b[0] as f32, b[1] as f32);
                c.stroke();
            }
            Prim::Arc {
                center,
                radius,
                start,
                end,
            } => {
                arc_path(&mut c, *center, *radius, *start, *end);
                c.stroke();
            }
            Prim::Polyline { points, closed } => {
                if let Some(p0) = points.first() {
                    c.move_to(p0[0] as f32, p0[1] as f32);
                    for p in &points[1..] {
                        c.line_to(p[0] as f32, p[1] as f32);
                    }
                    if *closed {
                        c.close_path();
                    }
                    c.stroke();
                }
            }
            Prim::Fill { loops } => {
                for l in loops {
                    if let Some(p0) = l.first() {
                        c.move_to(p0[0] as f32, p0[1] as f32);
                        for p in &l[1..] {
                            c.line_to(p[0] as f32, p[1] as f32);
                        }
                        c.close_path();
                    }
                }
                // A stroke in the fill colour closes hairline seams between
                // adjacent fills (shaded faces).
                if item.pen.weight > 0.0 {
                    c.fill_even_odd_and_stroke();
                } else {
                    c.fill_even_odd();
                }
            }
            Prim::Text {
                at,
                height,
                angle,
                text,
                ..
            } => {
                let mut glyphs = Vec::with_capacity(text.len() * 2);
                for ch in text.chars() {
                    let gid = face
                        .glyph_index(ch)
                        .and_then(|g| remapper.get(g.0))
                        .unwrap_or(0);
                    glyphs.extend_from_slice(&gid.to_be_bytes());
                }
                let (s, co) = angle.sin_cos();
                c.begin_text();
                c.set_font(Name(b"F1"), *height as f32);
                c.set_text_matrix([
                    co as f32,
                    s as f32,
                    -s as f32,
                    co as f32,
                    at[0] as f32,
                    at[1] as f32,
                ]);
                c.show(Str(&glyphs));
                c.end_text();
            }
        }
    }
    if layer.is_some() {
        c.end_marked_content();
    }
    c.finish().into_vec()
}

/// A counter-clockwise arc as cubic Béziers of at most 90° each.
fn arc_path(c: &mut Content, center: P2, r: f64, start: f64, end: f64) {
    let sweep = end - start;
    let n = ((sweep.abs() / std::f64::consts::FRAC_PI_2).ceil() as usize).max(1);
    let step = sweep / n as f64;
    let k = 4.0 / 3.0 * (step / 4.0).tan();
    let pt = |a: f64| [center[0] + r * a.cos(), center[1] + r * a.sin()];
    let p0 = pt(start);
    c.move_to(p0[0] as f32, p0[1] as f32);
    for i in 0..n {
        let a0 = start + step * i as f64;
        let a1 = a0 + step;
        let (p, q) = (pt(a0), pt(a1));
        let c1 = [p[0] - k * r * a0.sin(), p[1] + k * r * a0.cos()];
        let c2 = [q[0] + k * r * a1.sin(), q[1] - k * r * a1.cos()];
        c.cubic_to(
            c1[0] as f32,
            c1[1] as f32,
            c2[0] as f32,
            c2[1] as f32,
            q[0] as f32,
            q[1] as f32,
        );
    }
}
