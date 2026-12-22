// Finding the face of one shape that another shape's face lies on.
#pragma once

#include <BRepAdaptor_Surface.hxx>
#include <BRepBndLib.hxx>
#include <BRepBuilderAPI_MakeVertex.hxx>
#include <BRepClass_FaceClassifier.hxx>
#include <BRepExtrema_DistShapeShape.hxx>
#include <BRepTools.hxx>
#include <BRep_Tool.hxx>
#include <Bnd_Box.hxx>
#include <TopExp.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Face.hxx>
#include <gp_Pnt.hxx>
#include <gp_Pnt2d.hxx>

#include <algorithm>
#include <cmath>
#include <vector>

namespace ofk {

// Faces of `target` that an imported face lies on: the one whose surface
// passes through a point inside it.
struct FaceFinder {
  std::vector<TopoDS_Face> faces;
  std::vector<Bnd_Box> boxes;
  double tol;

  explicit FaceFinder(const TopoDS_Shape &target) {
    TopTools_IndexedMapOfShape map;
    TopExp::MapShapes(target, TopAbs_FACE, map);
    Bnd_Box all;
    for (int i = 1; i <= map.Extent(); i++) {
      faces.push_back(TopoDS::Face(map(i)));
      Bnd_Box b;
      BRepBndLib::Add(map(i), b);
      boxes.push_back(b);
      all.Add(b);
    }
    tol = all.IsVoid() ? 1e-4 : std::max(1e-6, std::sqrt(all.SquareExtent()) * 1e-6);
  }

  // A point inside the face: the middle of its parameter range when that
  // is on it, else the first point of a grid that is.
  static gp_Pnt inside(const TopoDS_Face &f) {
    BRepAdaptor_Surface s(f);
    double u0, u1, v0, v1;
    BRepTools::UVBounds(f, u0, u1, v0, v1);
    const double tol = BRep_Tool::Tolerance(f);
    for (int n : {1, 3, 7, 15}) {
      for (int i = 1; i <= n; i += 1)
        for (int j = 1; j <= n; j += 1) {
          const double u = u0 + (u1 - u0) * i / (n + 1), v = v0 + (v1 - v0) * j / (n + 1);
          BRepClass_FaceClassifier c(f, gp_Pnt2d(u, v), tol);
          if (c.State() == TopAbs_IN) return s.Value(u, v);
        }
    }
    return s.Value((u0 + u1) / 2, (v0 + v1) / 2);
  }

  int find(const TopoDS_Face &f) const {
    const gp_Pnt p = inside(f);
    const TopoDS_Vertex v = BRepBuilderAPI_MakeVertex(p).Vertex();
    int best = -1;
    double best_d = 1e100;
    for (size_t i = 0; i < faces.size(); i++) {
      if (boxes[i].IsOut(p)) continue;
      BRepExtrema_DistShapeShape d(v, faces[i]);
      if (!d.IsDone()) continue;
      if (d.Value() < best_d) {
        best_d = d.Value();
        best = static_cast<int>(i);
      }
    }
    return best_d < std::max(tol * 100, 1e-3) ? best : -1;
  }

  // The face a point lies on (within `reach`), for datum targets.
  int at(const gp_Pnt &p, double reach) const {
    const TopoDS_Vertex v = BRepBuilderAPI_MakeVertex(p).Vertex();
    int best = -1;
    double best_d = reach;
    for (size_t i = 0; i < faces.size(); i++) {
      if (boxes[i].Distance(Bnd_Box(p, p)) > best_d) continue;
      BRepExtrema_DistShapeShape d(v, faces[i]);
      if (d.IsDone() && d.Value() < best_d) {
        best_d = d.Value();
        best = static_cast<int>(i);
      }
    }
    return best;
  }
};

} // namespace ofk
