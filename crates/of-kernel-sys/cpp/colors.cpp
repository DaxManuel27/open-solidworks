// Face and body colours in STEP and IGES files, through XCAF.

#include "of-kernel-sys/cpp/colors.h"
#include "of-kernel-sys/cpp/facefind.h"
#include "of-kernel-sys/cpp/exchange.h"
#include "of-kernel-sys/cpp/ofk.h"
#include "of-kernel-sys/src/lib.rs.h"

#include <BRepGProp.hxx>
#include <BRep_Builder.hxx>
#include <GProp_GProps.hxx>
#include <IFSelect_ReturnStatus.hxx>
#include <IGESCAFControl_Reader.hxx>
#include <IGESCAFControl_Writer.hxx>
#include <IGESControl_Controller.hxx>
#include <Interface_Static.hxx>
#include <Message.hxx>
#include <Message_Messenger.hxx>
#include <Message_PrinterOStream.hxx>
#include <STEPCAFControl_Reader.hxx>
#include <STEPCAFControl_Writer.hxx>
#include <TDF_LabelSequence.hxx>
#include <TDataStd_Name.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Compound.hxx>
#include <TopoDS_Iterator.hxx>
#include <XCAFApp_Application.hxx>
#include <XCAFDoc_ColorTool.hxx>
#include <XCAFDoc_DocumentTool.hxx>
#include <XCAFDoc_ShapeTool.hxx>
#include <XCAFPrs.hxx>
#include <XCAFPrs_Style.hxx>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <map>
#include <stdexcept>
#include <string>
#include <vector>

namespace ofk {

namespace {

using Rgba = std::array<double, 4>;

void quiet() {
  Message::DefaultMessenger()->RemovePrinters(STANDARD_TYPE(Message_PrinterOStream));
  Interface_Static::SetCVal("write.step.unit", "MM");
}

// A document that closes when done with: the application keeps open ones, and
// all their geometry, until it ends.
struct ScopedDocument {
  Handle(TDocStd_Document) doc;
  ScopedDocument() {
    XCAFApp_Application::GetApplication()->NewDocument("MDTV-XCAF", doc);
    if (doc.IsNull()) throw std::runtime_error("could not create an exchange document");
  }
  ~ScopedDocument() {
    try {
      XCAFApp_Application::GetApplication()->Close(doc);
    } catch (const Standard_Failure &) {
      // It only stays open.
    }
  }
  ScopedDocument(const ScopedDocument &) = delete;
  ScopedDocument &operator=(const ScopedDocument &) = delete;
};

void fill(const Handle(TDocStd_Document) & doc, const Shape &s, rust::Str name, rust::Slice<const double> colors) {
  const TDF_Label part = XCAFDoc_DocumentTool::ShapeTool(doc->Main())->AddShape(s.shape, false);
  TDataStd_Name::Set(part, TCollection_ExtendedString(std::string(name).c_str(), true));
  paint(doc, part, s.shape, colors);
}

void descend(const XCAFPrs_IndexedDataMapOfShapeStyle &styles, const TopoDS_Shape &shape, const XCAFPrs_Style *inherited,
             const XCAFPrs_Style *over, const TopTools_IndexedMapOfShape &faces, std::vector<const XCAFPrs_Style *> &out,
             std::vector<char> &seen) {
  const XCAFPrs_Style *own =
      over != nullptr && shape.ShapeType() != TopAbs_FACE ? over : surface_style(styles, shape);
  const XCAFPrs_Style *style = own != nullptr ? own : inherited;
  if (shape.ShapeType() == TopAbs_FACE) {
    const int i = faces.FindIndex(shape) - 1;
    if (i < 0) return;
    // A face two bodies share shows the first one's colour.
    if (seen[i] == 0) out[i] = style;
    seen[i] = 1;
    return;
  }
  if (shape.ShapeType() > TopAbs_FACE) return;
  for (TopoDS_Iterator it(shape); it.More(); it.Next()) descend(styles, it.Value(), style, over, faces, out, seen);
}

double area(const TopoDS_Shape &f) {
  GProp_GProps props;
  BRepGProp::SurfaceProperties(f, props);
  return std::abs(props.Mass());
}

} // namespace

Quantity_ColorRGBA color_from_srgb(const double *rgba) {
  const auto unit = [&](int i) { return std::min(1.0, std::max(0.0, rgba[i])); };
  return Quantity_ColorRGBA(Quantity_Color(unit(0), unit(1), unit(2), Quantity_TOC_sRGB), static_cast<float>(unit(3)));
}

void color_to_srgb(const Quantity_ColorRGBA &c, double *rgba) {
  c.GetRGB().Values(rgba[0], rgba[1], rgba[2], Quantity_TOC_sRGB);
  rgba[3] = c.Alpha();
}

const XCAFPrs_Style *surface_style(const XCAFPrs_IndexedDataMapOfShapeStyle &styles, const TopoDS_Shape &shape) {
  const XCAFPrs_Style *s = styles.Seek(shape);
  return s != nullptr && s->IsSetColorSurf() ? s : nullptr;
}

void paint(const Handle(TDocStd_Document) & doc, const TDF_Label &part, const TopoDS_Shape &shape,
           rust::Slice<const double> colors) {
  if (colors.empty()) return;
  Handle(XCAFDoc_ShapeTool) tool = XCAFDoc_DocumentTool::ShapeTool(doc->Main());
  Handle(XCAFDoc_ColorTool) color_tool = XCAFDoc_DocumentTool::ColorTool(doc->Main());
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(shape, TopAbs_FACE, faces);
  const size_t n = static_cast<size_t>(faces.Extent());
  if (n == 0) return;
  if (colors.size() != n * 4) throw std::invalid_argument("the colours don't match the part's faces");
  std::vector<Rgba> wanted(n);
  for (size_t i = 0; i < n; i++)
    for (size_t k = 0; k < 4; k++) wanted[i][k] = colors[i * 4 + k];
  const auto set = [&](const TopoDS_Shape &s, const Rgba &c) {
    TDF_Label l = part;
    if (!s.IsSame(shape) && !tool->FindSubShape(part, s, l)) l = tool->AddSubShape(part, s);
    if (l.IsNull()) throw std::runtime_error("could not label a shape for its colour");
    color_tool->SetColor(l, color_from_srgb(c.data()), XCAFDoc_ColorSurf);
  };
  if (wanted[0][0] >= 0 && std::all_of(wanted.begin(), wanted.end(), [&](const Rgba &c) { return c == wanted[0]; })) {
    set(shape, wanted[0]);
    return;
  }
  std::vector<char> done(n, 0);
  const auto body = [&](const TopoDS_Shape &s) {
    TopTools_IndexedMapOfShape own;
    TopExp::MapShapes(s, TopAbs_FACE, own);
    std::vector<size_t> ids;
    std::map<Rgba, size_t> counts;
    for (int i = 1; i <= own.Extent(); i++) {
      const size_t f = static_cast<size_t>(faces.FindIndex(own(i)) - 1);
      ids.push_back(f);
      // A body with plain faces, or one sharing faces, has no colour of its own.
      if (wanted[f][0] < 0 || done[f] != 0) return;
      counts[wanted[f]]++;
    }
    if (counts.empty()) return;
    const Rgba common =
        std::max_element(counts.begin(), counts.end(), [](const auto &a, const auto &b) { return a.second < b.second; })->first;
    set(s, common);
    for (size_t f : ids) done[f] = wanted[f] == common ? 1 : 0;
  };
  for (TopExp_Explorer e(shape, TopAbs_SOLID); e.More(); e.Next()) body(e.Current());
  for (TopExp_Explorer e(shape, TopAbs_SHELL, TopAbs_SOLID); e.More(); e.Next()) body(e.Current());
  for (size_t f = 0; f < n; f++)
    if (done[f] == 0 && wanted[f][0] >= 0) set(faces(static_cast<int>(f) + 1), wanted[f]);
}

rust::Vec<double> face_colors(const XCAFPrs_IndexedDataMapOfShapeStyle &styles, const TopoDS_Shape &shape,
                              const XCAFPrs_Style *inherited, const XCAFPrs_Style *over) {
  rust::Vec<double> out;
  if (shape.IsNull() || (styles.IsEmpty() && inherited == nullptr && over == nullptr)) return out;
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(shape, TopAbs_FACE, faces);
  const size_t n = static_cast<size_t>(faces.Extent());
  std::vector<const XCAFPrs_Style *> found(n, nullptr);
  std::vector<char> seen(n, 0);
  descend(styles, shape, inherited, over, faces, found, seen);
  if (std::all_of(found.begin(), found.end(), [](const XCAFPrs_Style *s) { return s == nullptr; })) return out;
  for (const XCAFPrs_Style *s : found) {
    double c[4] = {-1, -1, -1, 1};
    if (s != nullptr) color_to_srgb(s->GetColorSurfRGBA(), c);
    for (double v : c) out.push_back(v);
  }
  return out;
}

void write_step_colored(const Shape &s, rust::Str name, rust::Slice<const double> colors, rust::Str path) {
  const ExchangeLock lock;
  quiet();
  const ScopedDocument document;
  const Handle(TDocStd_Document) &doc = document.doc;
  fill(doc, s, name, colors);
  STEPCAFControl_Writer w;
  w.SetNameMode(true);
  w.SetColorMode(true);
  if (!w.Transfer(doc, STEPControl_AsIs)) throw std::runtime_error("could not convert part to STEP");
  if (w.Write(std::string(path).c_str()) != IFSelect_RetDone) throw std::runtime_error("could not write STEP file");
}

void write_iges_colored(const Shape &s, rust::Str name, rust::Slice<const double> colors, rust::Str path) {
  const ExchangeLock lock;
  quiet();
  IGESControl_Controller::Init();
  const ScopedDocument document;
  const Handle(TDocStd_Document) &doc = document.doc;
  fill(doc, s, name, colors);
  // As solids, the way write_iges does; the writer reads it when created.
  const int mode = Interface_Static::IVal("write.iges.brep.mode");
  Interface_Static::SetIVal("write.iges.brep.mode", 1);
  IGESCAFControl_Writer w;
  Interface_Static::SetIVal("write.iges.brep.mode", mode);
  w.SetColorMode(true);
  if (!w.Transfer(doc)) throw std::runtime_error("could not convert part to IGES");
  w.ComputeModel();
  if (!w.Write(std::string(path).c_str())) throw std::runtime_error("could not write IGES file");
}

std::unique_ptr<Shape> read_colored(rust::Str path, bool iges, rust::Vec<double> &colors) {
  const ExchangeLock lock;
  quiet();
  const ScopedDocument document;
  const Handle(TDocStd_Document) &doc = document.doc;
  const std::string file(path);
  bool ok = false;
  if (iges) {
    IGESControl_Controller::Init();
    IGESCAFControl_Reader r;
    r.SetColorMode(true);
    ok = r.ReadFile(file.c_str()) == IFSelect_RetDone && r.Transfer(doc);
  } else {
    STEPCAFControl_Reader r;
    r.SetColorMode(true);
    ok = r.ReadFile(file.c_str()) == IFSelect_RetDone && r.Transfer(doc);
  }
  if (!ok) throw std::runtime_error("could not read the file's colours");
  TDF_LabelSequence roots;
  XCAFDoc_DocumentTool::ShapeTool(doc->Main())->GetFreeShapes(roots);
  XCAFPrs_IndexedDataMapOfShapeStyle styles;
  BRep_Builder b;
  TopoDS_Compound all;
  b.MakeCompound(all);
  for (int i = 1; i <= roots.Length(); i++) {
    XCAFPrs::CollectStyleSettings(roots(i), TopLoc_Location(), styles);
    const TopoDS_Shape s = XCAFDoc_ShapeTool::GetShape(roots(i));
    if (!s.IsNull()) b.Add(all, s);
  }
  colors = face_colors(styles, all, nullptr);
  return std::make_unique<Shape>(all);
}

rust::Vec<uint32_t> match_faces(const Shape &source, const Shape &target, rust::Slice<const uint32_t> faces,
                                rust::Slice<const uint32_t> hints) {
  if (faces.size() != hints.size()) throw std::invalid_argument("every face needs a hint");
  const FaceFinder from(source.shape), to(target.shape);
  const size_t n = from.faces.size();
  std::vector<double> tolerance(n);
  for (size_t i = 0; i < n; i++) tolerance[i] = BRep_Tool::Tolerance(from.faces[i]);
  std::vector<char> used(n, 0);
  rust::Vec<uint32_t> out;
  for (size_t k = 0; k < faces.size(); k++) {
    if (faces[k] >= to.faces.size()) throw std::out_of_range("no such face");
    const TopoDS_Face &face = to.faces[faces[k]];
    const Bnd_Box &box = to.boxes[faces[k]];
    const double reach = std::max(from.tol, to.tol) * 10 + BRep_Tool::Tolerance(face);
    const auto alike = [&](size_t i) {
      const Bnd_Box &other = from.boxes[i];
      if (box.IsVoid() || other.IsVoid()) return false;
      const double eps = reach + tolerance[i];
      return box.CornerMin().Distance(other.CornerMin()) < eps && box.CornerMax().Distance(other.CornerMax()) < eps;
    };
    int best = -1;
    if (hints[k] < n && used[hints[k]] == 0 && alike(hints[k])) best = static_cast<int>(hints[k]);
    if (best < 0) {
      std::vector<size_t> found;
      for (size_t i = 0; i < n; i++)
        if (used[i] == 0 && alike(i)) found.push_back(i);
      if (found.size() == 1) best = static_cast<int>(found[0]);
      if (found.size() > 1) {
        // Faces with the same box may still lie apart, like the halves of a
        // square cut along its diagonal.
        const int on = from.find(face);
        if (std::any_of(found.begin(), found.end(), [&](size_t i) { return static_cast<int>(i) == on; })) best = on;
        const double own = area(face);
        double off = 1e100;
        for (size_t i : found) {
          if (best == on && on >= 0) break;
          const double d = std::abs(area(from.faces[i]) - own);
          if (d < off) {
            off = d;
            best = static_cast<int>(i);
          }
        }
      }
    }
    // Healing may have split the face: take the one it lies on.
    if (best >= 0) used[best] = 1;
    else best = from.find(face);
    out.push_back(best < 0 ? UINT32_MAX : static_cast<uint32_t>(best));
  }
  return out;
}

} // namespace ofk
