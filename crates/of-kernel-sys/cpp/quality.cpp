// Surface quality queries for Phase 7 analyses: exact curvature at
// tessellation nodes, the angle between faces along shared edges, and the
// curvature of edges for combs. All results are read from the exact
// geometry; the triangulation only chooses where to sample.

#include "of-kernel-sys/cpp/ofk.h"
#include "of-kernel-sys/src/lib.rs.h"

#include <BRepAdaptor_Curve.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <BRepLProp_CLProps.hxx>
#include <BRepLProp_SLProps.hxx>
#include <BRepMesh_IncrementalMesh.hxx>
#include <BRep_Tool.hxx>
#include <Geom2d_Curve.hxx>
#include <Poly_Triangulation.hxx>
#include <TopExp.hxx>
#include <TopTools_IndexedDataMapOfShapeListOfShape.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopTools_ListOfShape.hxx>
#include <TopoDS.hxx>
#include <gp_Pnt2d.hxx>

#include <cmath>
#include <limits>
#include <stdexcept>

namespace ofk {

namespace {

constexpr double NaN = std::numeric_limits<double>::quiet_NaN();

// Outward normal of a face at (u, v), or false where it is undefined.
bool outward_normal(const BRepAdaptor_Surface &surf, const TopoDS_Face &face, double u, double v,
                    gp_Dir &out) {
  BRepLProp_SLProps props(surf, u, v, 1, 1e-9);
  if (!props.IsNormalDefined()) return false;
  out = props.Normal();
  if (face.Orientation() == TopAbs_REVERSED) out.Reverse();
  return true;
}

} // namespace

// Principal curvatures at every node of the triangulation `tessellate`
// makes with the same tolerances, in its order: `[kmin, kmax]` per node,
// signed so that convex (bulging outward) is positive. NaN where the
// curvature is undefined (cone apex, sphere pole).
rust::Vec<double> vertex_curvatures(const Shape &s, double linear, double angular) {
  BRepMesh_IncrementalMesh mesher(s.shape, linear, false, angular, true);
  auto faces = s.map(TopAbs_FACE);
  rust::Vec<double> out;
  for (int i = 1; i <= faces->Extent(); ++i) {
    const TopoDS_Face &face = TopoDS::Face((*faces)(i));
    TopLoc_Location loc;
    Handle(Poly_Triangulation) tri = BRep_Tool::Triangulation(face, loc);
    if (tri.IsNull()) continue;
    const bool rev = face.Orientation() == TopAbs_REVERSED;
    BRepAdaptor_Surface surf(face, false);
    for (int n = 1; n <= tri->NbNodes(); ++n) {
      double k1 = NaN, k2 = NaN;
      if (tri->HasUVNodes()) {
        const gp_Pnt2d uv = tri->UVNode(n);
        BRepLProp_SLProps props(surf, uv.X(), uv.Y(), 2, 1e-9);
        if (props.IsCurvatureDefined()) {
          // OCCT measures curvature against D1U x D1V; convex faces bend
          // away from the outward normal, which OCCT counts negative.
          double a = -props.MinCurvature();
          double b = -props.MaxCurvature();
          if (rev) {
            a = -a;
            b = -b;
          }
          k1 = std::min(a, b);
          k2 = std::max(a, b);
        }
      }
      out.push_back(k1);
      out.push_back(k2);
    }
  }
  return out;
}

// The angle between the two faces along an edge at `samples` evenly spaced
// points: `[x y z angle]` per sample, radians. Fails on edges that don't
// have exactly two faces.
rust::Vec<double> edge_continuity(const Shape &s, uint32_t edge, uint32_t samples) {
  auto edges = s.map(TopAbs_EDGE);
  if (edge >= static_cast<uint32_t>(edges->Extent())) throw std::runtime_error("no such edge");
  const TopoDS_Edge &e = TopoDS::Edge((*edges)(static_cast<int>(edge) + 1));
  if (BRep_Tool::Degenerated(e)) throw std::runtime_error("the edge is degenerate");
  TopTools_IndexedDataMapOfShapeListOfShape ancestors;
  TopExp::MapShapesAndUniqueAncestors(s.shape, TopAbs_EDGE, TopAbs_FACE, ancestors);
  const int k = ancestors.FindIndex(e);
  if (k == 0) throw std::runtime_error("the edge has no faces");
  const TopTools_ListOfShape &list = ancestors.FindFromIndex(k);
  if (list.Extent() != 2) throw std::runtime_error("the edge is not shared by two faces");
  const TopoDS_Face f1 = TopoDS::Face(list.First());
  const TopoDS_Face f2 = TopoDS::Face(list.Last());
  double a1, b1, a2, b2;
  Handle(Geom2d_Curve) c1 = BRep_Tool::CurveOnSurface(e, f1, a1, b1);
  Handle(Geom2d_Curve) c2 = BRep_Tool::CurveOnSurface(e, f2, a2, b2);
  if (c1.IsNull() || c2.IsNull()) throw std::runtime_error("the edge has no curve on a face");
  BRepAdaptor_Surface s1(f1, false), s2(f2, false);
  BRepAdaptor_Curve curve(e);
  const uint32_t n = std::max<uint32_t>(samples, 2);
  rust::Vec<double> out;
  for (uint32_t i = 0; i < n; ++i) {
    // Keep off the very ends, where a neighbouring face may pinch.
    const double t = (i + 0.5) / n;
    const gp_Pnt p = curve.Value(curve.FirstParameter() +
                                 t * (curve.LastParameter() - curve.FirstParameter()));
    const gp_Pnt2d uv1 = c1->Value(a1 + t * (b1 - a1));
    const gp_Pnt2d uv2 = c2->Value(a2 + t * (b2 - a2));
    gp_Dir n1, n2;
    double angle = NaN;
    if (outward_normal(s1, f1, uv1.X(), uv1.Y(), n1) &&
        outward_normal(s2, f2, uv2.X(), uv2.Y(), n2))
      angle = n1.Angle(n2);
    out.push_back(p.X());
    out.push_back(p.Y());
    out.push_back(p.Z());
    out.push_back(angle);
  }
  return out;
}

// Curvature along an edge at `samples` evenly spaced points:
// `[x y z k nx ny nz]` per sample, with `n` the unit normal toward the
// centre of curvature (zero where the edge is straight).
rust::Vec<double> curve_curvature(const Shape &s, uint32_t edge, uint32_t samples) {
  auto edges = s.map(TopAbs_EDGE);
  if (edge >= static_cast<uint32_t>(edges->Extent())) throw std::runtime_error("no such edge");
  const TopoDS_Edge &e = TopoDS::Edge((*edges)(static_cast<int>(edge) + 1));
  if (BRep_Tool::Degenerated(e)) throw std::runtime_error("the edge is degenerate");
  BRepAdaptor_Curve curve(e);
  const uint32_t n = std::max<uint32_t>(samples, 2);
  rust::Vec<double> out;
  BRepLProp_CLProps props(curve, 2, 1e-9);
  for (uint32_t i = 0; i < n; ++i) {
    const double t =
        curve.FirstParameter() + (curve.LastParameter() - curve.FirstParameter()) * i / (n - 1);
    props.SetParameter(t);
    const gp_Pnt p = props.Value();
    double k = 0;
    gp_Dir nr(0, 0, 1);
    bool has_normal = false;
    if (props.IsTangentDefined()) {
      k = props.Curvature();
      if (k > 1e-12) {
        props.Normal(nr);
        has_normal = true;
      }
    }
    out.push_back(p.X());
    out.push_back(p.Y());
    out.push_back(p.Z());
    out.push_back(k);
    out.push_back(has_normal ? nr.X() : 0.0);
    out.push_back(has_normal ? nr.Y() : 0.0);
    out.push_back(has_normal ? nr.Z() : 0.0);
  }
  return out;
}

} // namespace ofk
