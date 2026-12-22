// Surface quality queries for Phase 7 analyses: exact curvature at
// tessellation nodes, the angle between faces along shared edges, and the
// curvature of edges for combs. All results are read from the exact
// geometry; the triangulation only chooses where to sample.

#include "of-kernel-sys/cpp/ofk.h"
#include "of-kernel-sys/src/lib.rs.h"

#include <BRepAdaptor_Curve.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepGProp.hxx>
#include <GProp_GProps.hxx>
#include <GProp_PrincipalProps.hxx>
#include <ShapeFix_Shape.hxx>
#include <TopoDS_Vertex.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <BRepLProp_CLProps.hxx>
#include <BRepLProp_SLProps.hxx>
#include <BRepMesh_IncrementalMesh.hxx>
#include <BRep_Tool.hxx>
#include <Geom2d_Curve.hxx>
#include <Poly_Triangulation.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopTools_IndexedDataMapOfShapeListOfShape.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopTools_ListOfShape.hxx>
#include <TopoDS.hxx>
#include <gp_Pnt2d.hxx>

#include <algorithm>
#include <cmath>
#include <limits>
#include <memory>
#include <stdexcept>
#include <vector>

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

// Area properties of faces: area, centroid and the inertia tensor of the
// area (unit surface density) about the centroid.
MassProps surface_props(const Shape &s) {
  GProp_GProps sp;
  BRepGProp::SurfaceProperties(s.shape, sp);
  if (sp.Mass() <= 0) throw std::runtime_error("the faces have no area");
  MassProps out{};
  out.volume = 0;
  out.area = sp.Mass();
  const gp_XYZ c = sp.CentreOfMass().XYZ();
  out.center = Vec3{c.X(), c.Y(), c.Z()};
  gp_Mat m = sp.MatrixOfInertia();
  for (int r = 1; r <= 3; ++r)
    for (int col = 1; col <= 3; ++col) out.inertia.push_back(m(r, col));
  GProp_PrincipalProps pp = sp.PrincipalProperties();
  double i1, i2, i3;
  pp.Moments(i1, i2, i3);
  out.principal_moments = Vec3{i1, i2, i3};
  for (const gp_Vec &v : {pp.FirstAxisOfInertia(), pp.SecondAxisOfInertia(), pp.ThirdAxisOfInertia()})
    out.principal_axes.push_back(Vec3{v.X(), v.Y(), v.Z()});
  return out;
}

namespace {
// 0 C0 or worse, 1 G1, 2 C1, 3 G2, 4 C2 or better.
double continuity_rank(GeomAbs_Shape c) {
  switch (c) {
  case GeomAbs_C0: return 0;
  case GeomAbs_G1: return 1;
  case GeomAbs_C1: return 2;
  case GeomAbs_G2: return 3;
  default: return 4;
  }
}
} // namespace

// What check entity and geometry analysis need, per sub-shape:
// faces `[valid area perimeter continuity]`, then edges
// `[valid length tolerance continuity degenerate]`, then vertices
// `[tolerance]`, in index order.
rust::Vec<double> entity_report(const Shape &s) {
  rust::Vec<double> out;
  auto faces = s.map(TopAbs_FACE);
  auto edges = s.map(TopAbs_EDGE);
  auto vertices = s.map(TopAbs_VERTEX);
  for (int i = 1; i <= faces->Extent(); ++i) {
    const TopoDS_Face &f = TopoDS::Face((*faces)(i));
    GProp_GProps a, l;
    BRepGProp::SurfaceProperties(f, a);
    BRepGProp::LinearProperties(f, l);
    BRepAdaptor_Surface surf(f, false);
    out.push_back(BRepCheck_Analyzer(f).IsValid() ? 1.0 : 0.0);
    out.push_back(a.Mass());
    out.push_back(l.Mass());
    out.push_back(std::min(continuity_rank(surf.UContinuity()), continuity_rank(surf.VContinuity())));
  }
  for (int i = 1; i <= edges->Extent(); ++i) {
    const TopoDS_Edge &e = TopoDS::Edge((*edges)(i));
    const bool degenerate = BRep_Tool::Degenerated(e);
    double length = 0, cont = 4;
    if (!degenerate) {
      GProp_GProps l;
      BRepGProp::LinearProperties(e, l);
      length = l.Mass();
      cont = continuity_rank(BRepAdaptor_Curve(e).Continuity());
    }
    out.push_back(BRepCheck_Analyzer(e).IsValid() ? 1.0 : 0.0);
    out.push_back(length);
    out.push_back(BRep_Tool::Tolerance(e));
    out.push_back(cont);
    out.push_back(degenerate ? 1.0 : 0.0);
  }
  for (int i = 1; i <= vertices->Extent(); ++i)
    out.push_back(BRep_Tool::Tolerance(TopoDS::Vertex((*vertices)(i))));
  return out;
}

// How the faces meet along each edge, in index order: 1 convex (an outside
// corner), -1 concave (an inside corner), 0 tangent, a seam or a free edge.
// Edges that change along their length take the type of most of their length.
// `BRepOffset_Analyse` would do, but it measures both faces again for every
// edge, which takes seconds on a plate with a thousand holes.
rust::Vec<int8_t> edge_convexity(const Shape &s) {
  // Faces within 1° count as tangent.
  constexpr double tolerance = 1.0 * M_PI / 180.0;
  constexpr int samples = 5;
  auto edges = s.map(TopAbs_EDGE);
  auto faces = s.map(TopAbs_FACE);
  // Each edge's faces, with its orientation in each: walking along it with
  // the outward normal up, the face lies to the left.
  struct Side {
    int face;
    TopAbs_Orientation along;
  };
  std::vector<std::vector<Side>> sides(edges->Extent());
  std::vector<std::unique_ptr<BRepAdaptor_Surface>> surfaces;
  for (int f = 1; f <= faces->Extent(); ++f) {
    surfaces.push_back(std::make_unique<BRepAdaptor_Surface>(TopoDS::Face((*faces)(f)), false));
    for (TopExp_Explorer x((*faces)(f), TopAbs_EDGE); x.More(); x.Next())
      sides[edges->FindIndex(x.Current()) - 1].push_back({f, x.Current().Orientation()});
  }
  rust::Vec<int8_t> out;
  out.reserve(edges->Extent());
  for (int i = 1; i <= edges->Extent(); ++i) {
    const TopoDS_Edge &e = TopoDS::Edge((*edges)(i));
    const auto &on = sides[i - 1];
    if (BRep_Tool::Degenerated(e) || on.size() != 2 || on[0].face == on[1].face) {
      out.push_back(0);
      continue;
    }
    const TopoDS_Face &f1 = TopoDS::Face((*faces)(on[0].face));
    const TopoDS_Face &f2 = TopoDS::Face((*faces)(on[1].face));
    double a, b;
    Handle(Geom2d_Curve) c1 = BRep_Tool::CurveOnSurface(e, f1, a, b);
    Handle(Geom2d_Curve) c2 = BRep_Tool::CurveOnSurface(e, f2, a, b);
    int convex = 0, concave = 0;
    if (!c1.IsNull() && !c2.IsNull()) {
      BRepAdaptor_Curve curve(e);
      const double first = curve.FirstParameter(), last = curve.LastParameter();
      for (int j = 0; j < samples; ++j) {
        // Keep off the very ends, where a neighbouring face may pinch.
        const double t = first + (j + 0.5) / samples * (last - first);
        const gp_Pnt2d uv1 = c1->Value(t), uv2 = c2->Value(t);
        gp_Dir n1, n2;
        gp_Pnt p;
        gp_Vec along;
        curve.D1(t, p, along);
        if (!outward_normal(*surfaces[on[0].face - 1], f1, uv1.X(), uv1.Y(), n1) ||
            !outward_normal(*surfaces[on[1].face - 1], f2, uv2.X(), uv2.Y(), n2) ||
            n1.Angle(n2) <= tolerance)
          continue;
        if (on[0].along == TopAbs_REVERSED) along.Reverse();
        // Into the first face; the second turns away from it when convex.
        (gp_Vec(n1).Crossed(along).Dot(gp_Vec(n2)) < 0 ? convex : concave)++;
      }
    }
    out.push_back(convex > concave ? 1 : concave > 0 ? -1 : 0);
  }
  return out;
}

// How each edge should be drawn, in index order: 0 sharp or free, 1 between
// two faces tangent along its whole length (G1), 2 a smooth seam, where a
// closed face meets itself. Runs with every tessellation, so it only samples
// normals and most sharp edges take one sample.
rust::Vec<uint8_t> edge_smoothness(const Shape &s) {
  // Fillets on imported faces are tangent to about 0.01 degrees; the
  // smallest useful draft is well above this.
  constexpr double tolerance = 0.1 * M_PI / 180.0;
  constexpr int samples = 3;
  auto edges = s.map(TopAbs_EDGE);
  auto faces = s.map(TopAbs_FACE);
  TopTools_IndexedDataMapOfShapeListOfShape ancestors;
  TopExp::MapShapesAndUniqueAncestors(s.shape, TopAbs_EDGE, TopAbs_FACE, ancestors);
  std::vector<std::unique_ptr<BRepAdaptor_Surface>> surfaces(faces->Extent());
  auto surface = [&](const TopoDS_Face &f) -> const BRepAdaptor_Surface & {
    auto &a = surfaces[faces->FindIndex(f) - 1];
    if (!a) a = std::make_unique<BRepAdaptor_Surface>(f, false);
    return *a;
  };
  rust::Vec<uint8_t> out;
  out.reserve(edges->Extent());
  for (int i = 1; i <= edges->Extent(); ++i) {
    const TopoDS_Edge &e = TopoDS::Edge((*edges)(i));
    const int k = BRep_Tool::Degenerated(e) ? 0 : ancestors.FindIndex(e);
    if (k == 0) {
      out.push_back(0);
      continue;
    }
    const TopTools_ListOfShape &list = ancestors.FindFromIndex(k);
    const TopoDS_Face f1 = TopoDS::Face(list.First());
    const bool seam = list.Extent() == 1 && BRep_Tool::IsClosed(e, f1);
    if (!seam && list.Extent() != 2) {
      out.push_back(0);
      continue;
    }
    const TopoDS_Face f2 = TopoDS::Face(list.Last());
    double a1, b1, a2, b2;
    // A seam has one curve on the face for each of its orientations.
    Handle(Geom2d_Curve) c1 = BRep_Tool::CurveOnSurface(e, f1, a1, b1);
    Handle(Geom2d_Curve) c2 =
        BRep_Tool::CurveOnSurface(seam ? TopoDS::Edge(e.Reversed()) : e, f2, a2, b2);
    int smooth = 0;
    if (!c1.IsNull() && !c2.IsNull()) {
      const BRepAdaptor_Surface &s1 = surface(f1), &s2 = surface(f2);
      for (int j = 0; j < samples; ++j) {
        // Keep off the very ends, where a neighbouring face may pinch.
        const double t = (j + 0.5) / samples;
        const gp_Pnt2d uv1 = c1->Value(a1 + t * (b1 - a1));
        const gp_Pnt2d uv2 = c2->Value(a2 + t * (b2 - a2));
        gp_Dir n1, n2;
        if (!outward_normal(s1, f1, uv1.X(), uv1.Y(), n1) ||
            !outward_normal(s2, f2, uv2.X(), uv2.Y(), n2) || n1.Angle(n2) > tolerance)
          break;
        ++smooth;
      }
    }
    out.push_back(smooth < samples ? 0 : seam ? 2 : 1);
  }
  return out;
}

// Repair faces, wires and edges with ShapeFix at `precision`.
std::unique_ptr<Shape> fix_shape(const Shape &s, double precision) {
  ShapeFix_Shape fix(s.shape);
  fix.SetPrecision(precision);
  fix.SetMaxTolerance(precision * 10);
  fix.Perform();
  return std::make_unique<Shape>(fix.Shape());
}

} // namespace ofk
