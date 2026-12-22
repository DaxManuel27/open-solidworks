// Surface colours in XCAF documents. The rest of OpenForge has four numbers
// per face, in `TopExp::MapShapes` order: red, green and blue as sRGB and
// opacity, all 0-1, with red below 0 for a face without a colour. No numbers
// at all means no face has one.
#pragma once

#include "rust/cxx.h"

#include <Quantity_ColorRGBA.hxx>
#include <TDF_Label.hxx>
#include <TDocStd_Document.hxx>
#include <TopLoc_Location.hxx>
#include <TopoDS_Shape.hxx>
#include <XCAFPrs_IndexedDataMapOfShapeStyle.hxx>

namespace ofk {

// Quantity_Color holds linear RGB; these convert from and to sRGB.
Quantity_ColorRGBA color_from_srgb(const double *rgba);
void color_to_srgb(const Quantity_ColorRGBA &c, double *rgba);

// Colour the faces of `shape`, which `part` holds. A colour all faces share
// goes on the part, the most common one on each fully coloured body, and only
// what is left on faces.
void paint(const Handle(TDocStd_Document) & doc, const TDF_Label &part, const TopoDS_Shape &shape,
           rust::Slice<const double> colors);

// The surface colour `styles` gives `shape` itself, if any.
const XCAFPrs_Style *surface_style(const XCAFPrs_IndexedDataMapOfShapeStyle &styles, const TopoDS_Shape &shape);

// Per-face colours of `shape`: each face shows the style nearest to it, from
// itself up through its shell, solid and compounds to `inherited`. `over`, if
// any, replaces every style but the faces' own.
rust::Vec<double> face_colors(const XCAFPrs_IndexedDataMapOfShapeStyle &styles, const TopoDS_Shape &shape,
                              const XCAFPrs_Style *inherited, const XCAFPrs_Style *over = nullptr);

} // namespace ofk
