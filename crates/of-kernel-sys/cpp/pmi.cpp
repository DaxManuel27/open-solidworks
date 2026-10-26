// Semantic PMI in STEP AP242: dimensions, geometric tolerances and datums
// tied to faces, with their presentation (leader and dimension lines, text
// position and plane). Written and read through XCAF.

#include "of-kernel-sys/cpp/ofk.h"
#include "of-kernel-sys/src/lib.rs.h"

#include <BRepAdaptor_Surface.hxx>
#include <Interface_InterfaceModel.hxx>
#include <StepData_StepModel.hxx>
#include <StepGeom_Axis2Placement3d.hxx>
#include <StepGeom_CartesianPoint.hxx>
#include <StepGeom_Direction.hxx>
#include <StepRepr_DescriptiveRepresentationItem.hxx>
#include <StepDimTol_Datum.hxx>
#include <StepRepr_ShapeAspectRelationship.hxx>
#include <StepVisual_CameraModelD3.hxx>
#include <StepVisual_PlanarBox.hxx>
#include <StepVisual_ViewVolume.hxx>
#include <XSControl_WorkSession.hxx>
#include <gp.hxx>
#include <BRepClass_FaceClassifier.hxx>
#include <BRep_Tool.hxx>
#include <gp_Pnt2d.hxx>
#include <DESTEP_Parameters.hxx>
#include <BRepBndLib.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeVertex.hxx>
#include <BRepExtrema_DistShapeShape.hxx>
#include <BRepTools.hxx>
#include <BRep_Builder.hxx>
#include <Bnd_Box.hxx>
#include <IFSelect_ReturnStatus.hxx>
#include <Interface_Static.hxx>
#include <Message.hxx>
#include <Message_Messenger.hxx>
#include <Message_PrinterOStream.hxx>
#include <STEPCAFControl_Reader.hxx>
#include <STEPCAFControl_Writer.hxx>
#include <TCollection_HAsciiString.hxx>
#include <TDF_Label.hxx>
#include <TDF_LabelSequence.hxx>
#include <TDataStd_Name.hxx>
#include <TDocStd_Document.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Compound.hxx>
#include <XCAFApp_Application.hxx>
#include <XCAFDimTolObjects_DatumObject.hxx>
#include <XCAFDimTolObjects_DatumTargetType.hxx>
#include <XCAFDimTolObjects_DimensionObject.hxx>
#include <XCAFDimTolObjects_GeomToleranceObject.hxx>
#include <XCAFDoc_Datum.hxx>
#include <XCAFDoc_DimTolTool.hxx>
#include <XCAFDoc_Dimension.hxx>
#include <XCAFDoc_DocumentTool.hxx>
#include <XCAFDoc_GeomTolerance.hxx>
#include <XCAFDoc_ShapeTool.hxx>
#include <XCAFDoc_View.hxx>
#include <XCAFDoc_ViewTool.hxx>
#include <XCAFView_Object.hxx>
#include <gp_Vec.hxx>
#include <gp_Ax2.hxx>
#include <gp_Dir.hxx>
#include <gp_Pnt.hxx>

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <iterator>
#include <cmath>
#include <map>
#include <unordered_map>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace ofk {

namespace {

// Our codes, shared with `src/lib.rs`.
enum : uint32_t { DIMENSION = 0, TOLERANCE = 1, DATUM = 2, NOTE = 3 };
enum : uint32_t { LINEAR = 0, ANGULAR = 1, DIAMETER = 2, RADIUS = 3, SIZE = 4 };

// Characteristics in `of_model::pmi::Characteristic` order.
const XCAFDimTolObjects_GeomToleranceType CHARACTERISTICS[] = {
    XCAFDimTolObjects_GeomToleranceType_Straightness,
    XCAFDimTolObjects_GeomToleranceType_Flatness,
    XCAFDimTolObjects_GeomToleranceType_CircularityOrRoundness,
    XCAFDimTolObjects_GeomToleranceType_Cylindricity,
    XCAFDimTolObjects_GeomToleranceType_ProfileOfLine,
    XCAFDimTolObjects_GeomToleranceType_ProfileOfSurface,
    XCAFDimTolObjects_GeomToleranceType_Angularity,
    XCAFDimTolObjects_GeomToleranceType_Perpendicularity,
    XCAFDimTolObjects_GeomToleranceType_Parallelism,
    XCAFDimTolObjects_GeomToleranceType_Position,
    XCAFDimTolObjects_GeomToleranceType_Concentricity,
    XCAFDimTolObjects_GeomToleranceType_Symmetry,
    XCAFDimTolObjects_GeomToleranceType_CircularRunout,
    XCAFDimTolObjects_GeomToleranceType_TotalRunout,
};
const size_t N_CHARACTERISTICS = sizeof(CHARACTERISTICS) / sizeof(CHARACTERISTICS[0]);

// ISO 286 fundamental deviations in XCAF's order, after None.
const char *VARIANCES[] = {"A", "B", "C",  "CD", "D", "E", "EF", "F", "FG", "G", "H", "JS", "J", "K",
                           "M", "N", "P", "R",  "S", "T", "U", "V",  "X", "Y",  "Z", "ZA", "ZB", "ZC"};
const size_t N_VARIANCES = sizeof(VARIANCES) / sizeof(VARIANCES[0]);

void quiet() {
  Message::DefaultMessenger()->RemovePrinters(STANDARD_TYPE(Message_PrinterOStream));
  Interface_Static::SetCVal("write.step.unit", "MM");
}

Handle(TDocStd_Document) document() {
  Handle(XCAFApp_Application) app = XCAFApp_Application::GetApplication();
  Handle(TDocStd_Document) doc;
  app->NewDocument("MDTV-XCAF", doc);
  if (doc.IsNull()) throw std::runtime_error("could not create a STEP document");
  return doc;
}

bool point3(const rust::Vec<double> &v, gp_Pnt &out) {
  if (v.size() != 3) return false;
  out = gp_Pnt(v[0], v[1], v[2]);
  return true;
}

bool dir3(const rust::Vec<double> &v, gp_Dir &out) {
  if (v.size() != 3) return false;
  const double n = std::sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  if (n < 1e-12) return false;
  out = gp_Dir(v[0] / n, v[1] / n, v[2] / n);
  return true;
}

// Leader and dimension lines as a compound of edges.
TopoDS_Shape lines(const rust::Vec<double> &v) {
  BRep_Builder b;
  TopoDS_Compound c;
  b.MakeCompound(c);
  for (size_t i = 0; i + 6 <= v.size(); i += 6) {
    gp_Pnt p(v[i], v[i + 1], v[i + 2]), q(v[i + 3], v[i + 4], v[i + 5]);
    if (p.Distance(q) < 1e-9) continue;
    b.Add(c, BRepBuilderAPI_MakeEdge(p, q).Edge());
  }
  return c;
}

// Text position, plane and lines shared by every kind of PMI object.
// Each presentation is written under a token, `OFPMI_<item>`, so the file
// can be finished afterwards: the token becomes the real text and saved
// views can refer to the item's callout.
std::string token(size_t i) { return "OFPMI_" + std::to_string(i); }

template <class Obj> void present(const Handle(Obj) & o, const StepPmi &it, size_t index) {
  gp_Pnt at, anchor;
  gp_Dir n, up;
  const bool has_at = point3(it.text_at, at);
  if (point3(it.point, anchor)) o->SetPoint(anchor);
  if (has_at) o->SetPointTextAttach(at);
  if (has_at && dir3(it.normal, n) && dir3(it.up, up) && std::abs(n.Dot(up)) < 0.99) {
    // gp_Ax2(origin, main direction (normal), X direction).
    o->SetPlane(gp_Ax2(at, n, up.Crossed(n)));
  }
  if (!it.lines.empty()) o->SetPresentation(lines(it.lines), new TCollection_HAsciiString(token(index).c_str()));
}

struct Fit {
  bool ok = false;
  XCAFDimTolObjects_DimensionFormVariance variance = XCAFDimTolObjects_DimensionFormVariance_None;
  XCAFDimTolObjects_DimensionGrade grade = XCAFDimTolObjects_DimensionGrade_IT01;
};

// "H7", "g6", "JS9", "IT01" style classes.
Fit parse_fit(const std::string &cls) {
  Fit f;
  size_t i = 0;
  while (i < cls.size() && std::isalpha(static_cast<unsigned char>(cls[i]))) i++;
  if (i == 0 || i == cls.size()) return f;
  std::string letters = cls.substr(0, i);
  for (auto &c : letters) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
  const std::string digits = cls.substr(i);
  for (size_t k = 0; k < N_VARIANCES; k++) {
    if (letters == VARIANCES[k]) {
      f.variance = static_cast<XCAFDimTolObjects_DimensionFormVariance>(k + 1);
      break;
    }
  }
  if (f.variance == XCAFDimTolObjects_DimensionFormVariance_None) return f;
  int grade = -1;
  if (digits == "01") grade = 0;
  else if (digits == "0") grade = 1;
  else {
    try {
      const int g = std::stoi(digits);
      if (g >= 1 && g <= 18) grade = g + 1;
    } catch (...) {
    }
  }
  if (grade < 0) return f;
  f.grade = static_cast<XCAFDimTolObjects_DimensionGrade>(grade);
  f.ok = true;
  return f;
}

std::string fit_text(bool hole, XCAFDimTolObjects_DimensionFormVariance v, XCAFDimTolObjects_DimensionGrade g) {
  const int k = static_cast<int>(v);
  if (k < 1 || static_cast<size_t>(k) > N_VARIANCES) return "";
  std::string letters = VARIANCES[k - 1];
  if (!hole)
    for (auto &c : letters) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
  const int gi = static_cast<int>(g);
  const std::string grade = gi == 0 ? "01" : gi == 1 ? "0" : std::to_string(gi - 1);
  return letters + grade;
}

// A STEP string: quotes doubled, non-ASCII as \X2\ (or \X4\) hex.
std::string step_string(const std::string &utf8) {
  std::string out;
  std::vector<uint32_t> wide;
  auto flush = [&]() {
    if (wide.empty()) return;
    bool big = false;
    for (uint32_t c : wide) big = big || c > 0xFFFF;
    char buf[16];
    out += big ? "\\X4\\" : "\\X2\\";
    for (uint32_t c : wide) {
      std::snprintf(buf, sizeof buf, big ? "%08X" : "%04X", c);
      out += buf;
    }
    out += "\\X0\\";
    wide.clear();
  };
  for (size_t i = 0; i < utf8.size();) {
    const unsigned char c = static_cast<unsigned char>(utf8[i]);
    uint32_t cp = c;
    size_t n = 1;
    if (c >= 0xF0 && i + 3 < utf8.size() + 0) {
      cp = ((c & 0x07u) << 18) | ((utf8[i + 1] & 0x3Fu) << 12) | ((utf8[i + 2] & 0x3Fu) << 6) | (utf8[i + 3] & 0x3Fu);
      n = 4;
    } else if (c >= 0xE0 && i + 2 < utf8.size()) {
      cp = ((c & 0x0Fu) << 12) | ((utf8[i + 1] & 0x3Fu) << 6) | (utf8[i + 2] & 0x3Fu);
      n = 3;
    } else if (c >= 0xC0 && i + 1 < utf8.size()) {
      cp = ((c & 0x1Fu) << 6) | (utf8[i + 1] & 0x3Fu);
      n = 2;
    }
    i += n;
    if (cp < 0x80) {
      flush();
      const char ch = static_cast<char>(cp);
      if (ch == '\'') out += "''";
      else if (ch == '\\') out += "\\\\";
      else out += ch;
    } else {
      wide.push_back(cp);
    }
  }
  flush();
  return out;
}

std::string real(double v) {
  char buf[64];
  std::snprintf(buf, sizeof buf, "%.10g", v);
  std::string s = buf;
  if (s.find_first_of(".eE") == std::string::npos) s += ".";
  return s;
}

std::string triple(const rust::Vec<double> &v) {
  return "(" + real(v[0]) + "," + real(v[1]) + "," + real(v[2]) + ")";
}

// The entity statement starting at `pos` (a line beginning `#id =`), up to
// its terminating `;` outside strings.
size_t statement_end(const std::string &t, size_t pos) {
  bool in_string = false;
  for (size_t i = pos; i < t.size(); i++) {
    if (t[i] == '\'') in_string = !in_string;
    else if (!in_string && t[i] == ';') return i;
  }
  return std::string::npos;
}

long entity_id_before(const std::string &t, size_t pos) {
  const size_t hash = t.rfind('#', pos);
  const size_t line = t.rfind('\n', pos);
  if (hash == std::string::npos || (line != std::string::npos && hash < line)) return -1;
  return std::strtol(t.c_str() + hash + 1, nullptr, 10);
}

// Put real texts in place of the tokens and add saved views.
void finish(const std::string &path, rust::Slice<const StepPmi> items, rust::Slice<const StepView> views) {
  std::ifstream in(path, std::ios::binary);
  std::string t((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
  in.close();
  // Callout entity per item.
  std::map<size_t, long> callouts;
  for (size_t i = items.size(); i-- > 0;) {
    const std::string needle = "'" + token(i) + "'";
    size_t at = 0;
    while ((at = t.find(needle, at)) != std::string::npos) {
      const size_t open = t.rfind('=', at);
      const bool callout = open != std::string::npos && t.compare(open, 20, "= DRAUGHTING_CALLOUT") == 0;
      if (callout && !callouts.count(i)) callouts[i] = entity_id_before(t, open);
      const std::string text = "'" + step_string(std::string(items[i].text)) + "'";
      t.replace(at, needle.size(), text);
      at += text.size();
    }
  }
  bool named = false;
  for (const auto &it : items) named = named || (!it.name.empty() && it.text_at.size() == 3);
  if (!views.empty() || named) {
    // The PMI's draughting model and its context.
    const size_t dm = t.find("= DRAUGHTING_MODEL(");
    long main_dm = -1;
    std::string context;
    auto last_ref = [&](size_t from) {
      const size_t end = statement_end(t, from);
      const size_t last = t.rfind('#', end);
      std::string c = t.substr(last, end - last);
      while (!c.empty() && (c.back() == ')' || std::isspace(static_cast<unsigned char>(c.back())))) c.pop_back();
      return c;
    };
    if (dm != std::string::npos) {
      main_dm = entity_id_before(t, dm);
      context = last_ref(dm);
    } else {
      // No PMI presentation: borrow the shape's representation context.
      const size_t shape = t.find("= ADVANCED_BREP_SHAPE_REPRESENTATION(");
      if (shape == std::string::npos) throw std::runtime_error("the STEP file has no representation context");
      context = last_ref(shape);
    }
    long next = 0;
    for (size_t at = 0; (at = t.find("\n#", at)) != std::string::npos; at++)
      next = std::max(next, std::strtol(t.c_str() + at + 2, nullptr, 10));
    next += 1;
    std::string add;
    auto ent = [&](const std::string &body) {
      const long id = next++;
      add += "#" + std::to_string(id) + " = " + body + ";\n";
      return "#" + std::to_string(id);
    };
    // What the text can't say (which size, a general tolerance), keyed by
    // the annotation's text position. Other readers ignore it.
    std::string notes;
    for (const auto &it : items) {
      if (it.name.empty() || it.text_at.size() != 3) continue;
      const std::string body = real(it.text_at[0]) + " " + real(it.text_at[1]) + " " + real(it.text_at[2]) + "|" + std::string(it.name);
      notes += (notes.empty() ? "" : ",") + ent("DESCRIPTIVE_REPRESENTATION_ITEM('openforge','" + step_string(body) + "')");
    }
    if (!notes.empty()) ent("REPRESENTATION('openforge semantics',(" + notes + ")," + context + ")");
    for (const auto &v : views) {
      if (v.position.size() != 3 || v.direction.size() != 3 || v.up.size() != 3) continue;
      const gp_Dir d(v.direction[0], v.direction[1], v.direction[2]);
      gp_Dir up(v.up[0], v.up[1], v.up[2]);
      // Camera frame: z toward the viewer, x to the right, y up.
      const gp_Dir z = d.Reversed();
      gp_Vec xv = gp_Vec(up).Crossed(gp_Vec(z));
      if (xv.Magnitude() < 1e-9) continue;
      const gp_Dir x(xv);
      rust::Vec<double> zd, xd;
      for (double c : {z.X(), z.Y(), z.Z()}) zd.push_back(c);
      for (double c : {x.X(), x.Y(), x.Z()}) xd.push_back(c);
      const std::string name = "'" + step_string(std::string(v.name)) + "'";
      // ISO 10303-46: the view reference system sits on the view plane (at
      // the target) with z toward the viewer; the projection point (the
      // eye) is in its coordinates.
      const gp_Pnt target = gp_Pnt(v.position[0], v.position[1], v.position[2]).Translated(gp_Vec(d) * v.distance);
      const std::string origin = ent("CARTESIAN_POINT('',(" + real(target.X()) + "," + real(target.Y()) + "," + real(target.Z()) + "))");
      const std::string a2p = ent("AXIS2_PLACEMENT_3D(''," + origin + "," + ent("DIRECTION(''," + triple(zd) + ")") + "," + ent("DIRECTION(''," + triple(xd) + ")") + ")");
      const std::string pp = ent("CARTESIAN_POINT('',(0.,0.," + real(v.distance) + "))");
      const std::string box = ent("PLANAR_BOX(''," + real(v.width) + "," + real(v.height) + "," +
                                  ent("AXIS2_PLACEMENT_2D(''," + ent("CARTESIAN_POINT('',(" + real(-v.width / 2) + "," + real(-v.height / 2) + "))") + "," + ent("DIRECTION('',(1.,0.))") + ")") + ")");
      // The view plane is at the reference system's origin.
      const std::string volume = ent("VIEW_VOLUME(.PARALLEL.," + pp + ",0.," + real(v.distance) + ",.F.," + real(-v.distance) + ",.F.,.F.," + box + ")");
      const std::string camera = ent("CAMERA_MODEL_D3_MULTI_CLIPPING(" + name + "," + a2p + "," + volume + ",())");
      std::string shown = camera;
      for (uint32_t i : v.items) {
        auto c = callouts.find(i);
        if (c != callouts.end() && c->second > 0) shown += ",#" + std::to_string(c->second);
      }
      const std::string model = ent("DRAUGHTING_MODEL(" + name + ",(" + shown + ")," + context + ")");
      if (main_dm > 0) ent("MECHANICAL_DESIGN_AND_DRAUGHTING_RELATIONSHIP('',''," + model + ",#" + std::to_string(main_dm) + ")");
    }
    const size_t endsec = t.rfind("ENDSEC;", t.rfind("END-ISO-10303-21"));
    if (endsec == std::string::npos) throw std::runtime_error("the STEP file has no data section end");
    t.insert(endsec, add);
  }
  std::ofstream outf(path, std::ios::binary | std::ios::trunc);
  outf << t;
  if (!outf) throw std::runtime_error("could not finish the STEP file");
}

} // namespace

void step_write_pmi(const Shape &s, rust::Str name, rust::Slice<const StepPmi> items,
                    rust::Slice<const StepView> views, rust::Str path) {
  quiet();
  Handle(TDocStd_Document) doc = document();
  Handle(XCAFDoc_ShapeTool) tool = XCAFDoc_DocumentTool::ShapeTool(doc->Main());
  Handle(XCAFDoc_DimTolTool) dimtol = XCAFDoc_DocumentTool::DimTolTool(doc->Main());
  const TDF_Label part = tool->AddShape(s.shape, false);
  TDataStd_Name::Set(part, TCollection_ExtendedString(std::string(name).c_str(), true));
  TopTools_IndexedMapOfShape faces;
  TopExp::MapShapes(s.shape, TopAbs_FACE, faces);
  std::map<uint32_t, TDF_Label> face_labels;
  auto face = [&](uint32_t i) -> TDF_Label {
    auto f = face_labels.find(i);
    if (f != face_labels.end()) return f->second;
    if (static_cast<int>(i) >= faces.Extent()) throw std::runtime_error("PMI refers to a face the part doesn't have");
    TDF_Label l;
    if (!tool->FindSubShape(part, faces(static_cast<int>(i) + 1), l)) l = tool->AddSubShape(part, faces(static_cast<int>(i) + 1));
    if (l.IsNull()) throw std::runtime_error("could not label a face for PMI");
    face_labels[i] = l;
    return l;
  };
  auto sequence = [&](const rust::Vec<uint32_t> &ids) {
    TDF_LabelSequence seq;
    for (uint32_t i : ids) seq.Append(face(i));
    return seq;
  };

  // Datum features by letter, and one datum label per letter and position.
  std::map<std::string, size_t> features;
  for (size_t i = 0; i < items.size(); i++)
    if (items[i].kind == DATUM && !items[i].datums.empty()) features[std::string(items[i].datums[0])] = i;
  std::map<std::pair<std::string, int>, TDF_Label> datum_labels;
  auto datum = [&](const std::string &letter, int position) -> TDF_Label {
    auto key = std::make_pair(letter, position);
    auto f = datum_labels.find(key);
    if (f != datum_labels.end()) return f->second;
    TDF_Label l = dimtol->AddDatum();
    Handle(XCAFDimTolObjects_DatumObject) o = new XCAFDimTolObjects_DatumObject();
    o->SetName(new TCollection_HAsciiString(letter.c_str()));
    o->SetPosition(position);
    auto feature = features.find(letter);
    // The datum feature symbol is presented once, on the first label.
    bool first = true;
    for (const auto &d : datum_labels) first = first && d.first.first != letter;
    if (feature != features.end()) {
      if (first) present(o, items[feature->second], feature->second);
      dimtol->SetDatum(sequence(items[feature->second].faces_a), l);
    }
    XCAFDoc_Datum::Set(l)->SetObject(o);
    datum_labels[key] = l;
    return l;
  };

  for (size_t index = 0; index < items.size(); index++) {
    const StepPmi &it = items[index];
    switch (it.kind) {
    case DIMENSION: {
      Handle(XCAFDimTolObjects_DimensionObject) o = new XCAFDimTolObjects_DimensionObject();
      switch (it.subtype) {
      case ANGULAR: o->SetType(XCAFDimTolObjects_DimensionType_Location_Angular); break;
      case DIAMETER: o->SetType(XCAFDimTolObjects_DimensionType_Size_Diameter); break;
      case RADIUS: o->SetType(XCAFDimTolObjects_DimensionType_Size_Radius); break;
      case SIZE: o->SetType(XCAFDimTolObjects_DimensionType_Size_Thickness); break;
      default: o->SetType(XCAFDimTolObjects_DimensionType_Location_LinearDistance); break;
      }
      o->SetValue(it.value);
      if (it.toleranced) {
        // XCAF keeps the lower deviation as a magnitude below the value.
        o->SetUpperTolValue(it.upper);
        o->SetLowerTolValue(-it.lower);
      }
      Fit fit = parse_fit(std::string(it.fit));
      // The writer prints a grade one past the one it is given (IT7 comes
      // out as '9' otherwise); the reader reads the number as written.
      const int grade = static_cast<int>(fit.grade) - 2;
      if (fit.ok && grade >= 0) {
        fit.grade = static_cast<XCAFDimTolObjects_DimensionGrade>(grade);
        o->SetClassOfTolerance(it.fit_hole, fit.variance, fit.grade);
      }
      o->SetSemanticName(new TCollection_HAsciiString(std::string(it.name).c_str()));
      present(o, it, index);
      TDF_Label l = dimtol->AddDimension();
      XCAFDoc_Dimension::Set(l)->SetObject(o);
      dimtol->SetDimension(sequence(it.faces_a), sequence(it.faces_b), l);
      break;
    }
    case TOLERANCE: {
      if (it.subtype >= N_CHARACTERISTICS) throw std::runtime_error("unknown geometric characteristic");
      Handle(XCAFDimTolObjects_GeomToleranceObject) o = new XCAFDimTolObjects_GeomToleranceObject();
      o->SetType(CHARACTERISTICS[it.subtype]);
      o->SetValue(it.value);
      if (it.diameter_zone) o->SetTypeOfValue(XCAFDimTolObjects_GeomToleranceTypeValue_Diameter);
      if (it.modifier == 1) o->SetMaterialRequirementModifier(XCAFDimTolObjects_GeomToleranceMatReqModif_M);
      if (it.modifier == 2) o->SetMaterialRequirementModifier(XCAFDimTolObjects_GeomToleranceMatReqModif_L);
      o->SetSemanticName(new TCollection_HAsciiString(std::string(it.name).c_str()));
      present(o, it, index);
      TDF_Label l = dimtol->AddGeomTolerance();
      XCAFDoc_GeomTolerance::Set(l)->SetObject(o);
      dimtol->SetGeomTolerance(sequence(it.faces_a), l);
      int position = 1;
      for (const auto &d : it.datums) dimtol->SetDatumToGeomTol(datum(std::string(d), position++), l);
      break;
    }
    default: break;
    }
  }
  // Datum features no tolerance refers to.
  for (const auto &f : features) {
    bool used = false;
    for (const auto &l : datum_labels) used = used || l.first.first == f.first;
    if (!used) datum(f.first, 1);
  }

  // Semantic PMI is AP242's: earlier schemas only carry the legacy form.
  DESTEP_Parameters params;
  params.InitFromStatic();
  params.WriteSchema = DESTEP_Parameters::WriteMode_StepSchema_AP242DIS;
  params.WriteUnit = UnitsMethods_LengthUnit_Millimeter;
  STEPCAFControl_Writer w;
  w.SetNameMode(true);
  w.SetDimTolMode(true);
  if (!w.Transfer(doc, params, STEPControl_AsIs)) throw std::runtime_error("could not convert the part and its PMI to STEP");
  if (w.Write(std::string(path).c_str()) != IFSelect_RetDone) throw std::runtime_error("could not write STEP file");
  finish(std::string(path), items, views);
}

namespace {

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

// Millimetres per unit of length in the file.
double length_scale(const Handle(Interface_InterfaceModel) & model) {
  Handle(StepData_StepModel) m = Handle(StepData_StepModel)::DownCast(model);
  if (m.IsNull()) return 1.0;
  const double unit = m->LocalLengthUnit();
  return unit > 0 ? unit : 1.0;
}

rust::Vec<double> vec3(const gp_XYZ &p) {
  rust::Vec<double> v;
  v.push_back(p.X());
  v.push_back(p.Y());
  v.push_back(p.Z());
  return v;
}

rust::Vec<double> edge_lines(const TopoDS_Shape &s) {
  rust::Vec<double> out;
  if (s.IsNull()) return out;
  for (TopExp_Explorer e(s, TopAbs_EDGE); e.More(); e.Next()) {
    TopoDS_Vertex a, b;
    TopExp::Vertices(TopoDS::Edge(e.Current()), a, b);
    if (a.IsNull() || b.IsNull()) continue;
    for (const auto &v : {a, b}) {
      const gp_Pnt p = BRep_Tool::Pnt(v);
      out.push_back(p.X());
      out.push_back(p.Y());
      out.push_back(p.Z());
    }
  }
  return out;
}

bool has_text_point(const Handle(XCAFDimTolObjects_DimensionObject) & o) { return o->HasTextPoint(); }
template <class Obj> bool has_text_point(const Handle(Obj) & o) { return o->HasPointText(); }

template <class Obj> void read_presentation(const Handle(Obj) & o, StepPmi &it) {
  if (has_text_point(o)) it.text_at = vec3(o->GetPointTextAttach().XYZ());
  if (o->HasPoint()) it.point = vec3(o->GetPoint().XYZ());
  if (o->HasPlane()) {
    it.normal = vec3(o->GetPlane().Direction().XYZ());
    it.up = vec3(o->GetPlane().YDirection().XYZ());
  }
  it.lines = edge_lines(o->GetPresentation());
  Handle(TCollection_HAsciiString) pn = o->GetPresentationName();
  if (!pn.IsNull() && it.text.empty()) it.text = pn->ToCString();
}

rust::Vec<uint32_t> face_ids(const Handle(XCAFDoc_ShapeTool) & tool, const TDF_LabelSequence &seq,
                             const FaceFinder &finder, bool &missing) {
  rust::Vec<uint32_t> out;
  for (int i = 1; i <= seq.Length(); i++) {
    const TopoDS_Shape s = tool->GetShape(seq(i));
    for (TopExp_Explorer e(s, TopAbs_FACE); e.More(); e.Next()) {
      const int f = finder.find(TopoDS::Face(e.Current()));
      if (f < 0) missing = true;
      else if (std::find(out.begin(), out.end(), static_cast<uint32_t>(f)) == out.end())
        out.push_back(static_cast<uint32_t>(f));
    }
  }
  return out;
}

StepPmi blank(uint32_t kind) {
  StepPmi it;
  it.kind = kind;
  it.subtype = 0;
  it.value = 0;
  it.upper = 0;
  it.lower = 0;
  it.toleranced = false;
  it.fit_hole = false;
  it.diameter_zone = false;
  it.modifier = 0;
  it.semantic = true;
  it.missing_faces = false;
  it.target = 0;
  it.target_number = 0;
  it.target_size = 0;
  return it;
}

} // namespace

StepPmiFile step_read_pmi(rust::Str path, const Shape &target) {
  quiet();
  Handle(TDocStd_Document) doc = document();
  STEPCAFControl_Reader r;
  r.SetNameMode(true);
  r.SetGDTMode(true);
  r.SetViewMode(true);
  if (r.ReadFile(std::string(path).c_str()) != IFSelect_RetDone) throw std::runtime_error("could not read STEP file");
  if (!r.Transfer(doc)) throw std::runtime_error("could not read the STEP file's PMI");
  Handle(XCAFDoc_ShapeTool) tool = XCAFDoc_DocumentTool::ShapeTool(doc->Main());
  Handle(XCAFDoc_DimTolTool) dimtol = XCAFDoc_DocumentTool::DimTolTool(doc->Main());
  const FaceFinder finder(target.shape);
  rust::Vec<StepPmi> out;
  // Item index per GD&T label, for saved views.
  std::unordered_map<TDF_Label, uint32_t> index_of;

  TDF_LabelSequence dims;
  dimtol->GetDimensionLabels(dims);
  for (int i = 1; i <= dims.Length(); i++) {
    Handle(XCAFDoc_Dimension) a;
    if (!dims(i).FindAttribute(XCAFDoc_Dimension::GetID(), a)) continue;
    Handle(XCAFDimTolObjects_DimensionObject) o = a->GetObject();
    if (o.IsNull()) continue;
    StepPmi it = blank(DIMENSION);
    switch (o->GetType()) {
    case XCAFDimTolObjects_DimensionType_Location_Angular:
    case XCAFDimTolObjects_DimensionType_Size_Angular: it.subtype = ANGULAR; break;
    case XCAFDimTolObjects_DimensionType_Size_Diameter:
    case XCAFDimTolObjects_DimensionType_Size_SphericalDiameter: it.subtype = DIAMETER; break;
    case XCAFDimTolObjects_DimensionType_Size_Radius:
    case XCAFDimTolObjects_DimensionType_Size_SphericalRadius: it.subtype = RADIUS; break;
    case XCAFDimTolObjects_DimensionType_Size_Thickness:
    case XCAFDimTolObjects_DimensionType_Size_CurveLength: it.subtype = SIZE; break;
    case XCAFDimTolObjects_DimensionType_CommonLabel:
    case XCAFDimTolObjects_DimensionType_DimensionPresentation:
      it.kind = NOTE;
      it.semantic = false;
      break;
    default: it.subtype = LINEAR; break;
    }
    it.value = o->GetValue();
    if (o->IsDimWithPlusMinusTolerance()) {
      it.toleranced = true;
      it.upper = o->GetUpperTolValue();
      it.lower = -o->GetLowerTolValue();
    }
    Standard_Boolean hole = false;
    XCAFDimTolObjects_DimensionFormVariance v;
    XCAFDimTolObjects_DimensionGrade g;
    if (o->IsDimWithClassOfTolerance() && o->GetClassOfTolerance(hole, v, g)) {
      it.fit = fit_text(hole, v, g);
      it.fit_hole = hole;
    }
    Handle(TCollection_HAsciiString) sn = o->GetSemanticName();
    if (!sn.IsNull()) it.name = sn->ToCString();
    read_presentation(o, it);
    TDF_LabelSequence first, second;
    XCAFDoc_DimTolTool::GetRefShapeLabel(dims(i), first, second);
    bool missing = false;
    it.faces_a = face_ids(tool, first, finder, missing);
    it.faces_b = face_ids(tool, second, finder, missing);
    it.missing_faces = missing;
    index_of[dims(i)] = static_cast<uint32_t>(out.size());
    out.push_back(std::move(it));
  }

  TDF_LabelSequence tols;
  dimtol->GetGeomToleranceLabels(tols);
  for (int i = 1; i <= tols.Length(); i++) {
    Handle(XCAFDoc_GeomTolerance) a;
    if (!tols(i).FindAttribute(XCAFDoc_GeomTolerance::GetID(), a)) continue;
    Handle(XCAFDimTolObjects_GeomToleranceObject) o = a->GetObject();
    if (o.IsNull()) continue;
    StepPmi it = blank(TOLERANCE);
    it.subtype = UINT32_MAX;
    for (size_t k = 0; k < N_CHARACTERISTICS; k++)
      if (CHARACTERISTICS[k] == o->GetType()) it.subtype = static_cast<uint32_t>(k);
    if (o->GetType() == XCAFDimTolObjects_GeomToleranceType_Coaxiality) it.subtype = 10;
    if (it.subtype == UINT32_MAX) {
      it.kind = NOTE;
      it.semantic = false;
    }
    it.value = o->GetValue();
    it.diameter_zone = o->GetTypeOfValue() == XCAFDimTolObjects_GeomToleranceTypeValue_Diameter;
    const auto m = o->GetMaterialRequirementModifier();
    it.modifier = m == XCAFDimTolObjects_GeomToleranceMatReqModif_M ? 1 : m == XCAFDimTolObjects_GeomToleranceMatReqModif_L ? 2 : 0;
    Handle(TCollection_HAsciiString) sn = o->GetSemanticName();
    if (!sn.IsNull()) it.name = sn->ToCString();
    read_presentation(o, it);
    // Datum references in precedence order.
    TDF_LabelSequence refs;
    XCAFDoc_DimTolTool::GetDatumWithObjectOfTolerLabels(tols(i), refs);
    std::vector<std::pair<int, std::string>> ordered;
    for (int k = 1; k <= refs.Length(); k++) {
      Handle(XCAFDoc_Datum) d;
      if (!refs(k).FindAttribute(XCAFDoc_Datum::GetID(), d) || d->GetObject().IsNull()) continue;
      Handle(TCollection_HAsciiString) n = d->GetObject()->GetName();
      ordered.emplace_back(d->GetObject()->GetPosition(), n.IsNull() ? std::string() : n->ToCString());
    }
    std::stable_sort(ordered.begin(), ordered.end(), [](const auto &x, const auto &y) { return x.first < y.first; });
    for (const auto &d : ordered) it.datums.push_back(rust::String(d.second));
    TDF_LabelSequence first, second;
    XCAFDoc_DimTolTool::GetRefShapeLabel(tols(i), first, second);
    bool missing = false;
    it.faces_a = face_ids(tool, first, finder, missing);
    it.missing_faces = missing;
    index_of[tols(i)] = static_cast<uint32_t>(out.size());
    out.push_back(std::move(it));
  }

  // Datum features: one per letter, on the faces some datum label names.
  TDF_LabelSequence datums;
  dimtol->GetDatumLabels(datums);
  std::map<std::string, size_t> seen;
  for (int i = 1; i <= datums.Length(); i++) {
    Handle(XCAFDoc_Datum) a;
    if (!datums(i).FindAttribute(XCAFDoc_Datum::GetID(), a) || a->GetObject().IsNull()) continue;
    Handle(XCAFDimTolObjects_DatumObject) o = a->GetObject();
    Handle(TCollection_HAsciiString) n = o->GetName();
    const std::string letter = n.IsNull() ? std::string() : n->ToCString();
    TDF_LabelSequence first, second;
    XCAFDoc_DimTolTool::GetRefShapeLabel(datums(i), first, second);
    bool missing = false;
    rust::Vec<uint32_t> faces = face_ids(tool, first, finder, missing);
    if (o->IsDatumTarget()) {
      // Each target is its own item: A1, A2, ... on the face it sits on.
      StepPmi it = blank(DATUM);
      it.datums.push_back(rust::String(letter));
      it.target_number = static_cast<uint32_t>(std::max(0, o->GetDatumTargetNumber()));
      it.text = letter + (it.target_number ? std::to_string(it.target_number) : std::string());
      switch (o->GetDatumTargetType()) {
      case XCAFDimTolObjects_DatumTargetType_Point: it.target = 1; break;
      case XCAFDimTolObjects_DatumTargetType_Line: it.target = 2; break;
      default: it.target = 3; break;
      }
      read_presentation(o, it);
      if (o->HasDatumTargetParams()) {
        const gp_Pnt p = o->GetDatumTargetAxis().Location();
        it.point = vec3(p.XYZ());
        it.target_size = o->GetDatumTargetLength();
        if (o->GetDatumTargetType() == XCAFDimTolObjects_DatumTargetType_Circle) it.target_size *= 2;
        if (faces.empty()) {
          const int f = finder.at(p, std::max(finder.tol * 1000, 1e-2));
          if (f >= 0) faces.push_back(static_cast<uint32_t>(f));
        }
      }
      if (faces.empty()) {
        const TopoDS_Shape t = o->GetDatumTarget();
        for (TopExp_Explorer x(t, TopAbs_FACE); !t.IsNull() && x.More(); x.Next()) {
          const int f = finder.find(TopoDS::Face(x.Current()));
          if (f >= 0) faces.push_back(static_cast<uint32_t>(f));
        }
      }
      it.faces_a = faces;
      it.missing_faces = missing && faces.empty();
      index_of[datums(i)] = static_cast<uint32_t>(out.size());
      out.push_back(std::move(it));
      continue;
    }
    auto s = seen.find(letter);
    if (s != seen.end()) {
      // A letter repeated per position: keep the one with faces.
      if (out[s->second].faces_a.empty() && !faces.empty()) out[s->second].faces_a = faces;
      index_of[datums(i)] = static_cast<uint32_t>(s->second);
      continue;
    }
    index_of[datums(i)] = static_cast<uint32_t>(out.size());
    StepPmi it = blank(DATUM);
    it.datums.push_back(rust::String(letter));
    it.text = letter;
    read_presentation(o, it);
    it.faces_a = faces;
    it.missing_faces = missing;
    seen[letter] = out.size();
    out.push_back(std::move(it));
  }

  // Datum features OCCT leaves without faces: features of size whose faces
  // the file lists in an ITEM_IDENTIFIED_REPRESENTATION_USAGE through a
  // SET_REPRESENTATION_ITEM, which OCCT doesn't decode (as in the NIST test
  // cases). Follow DATUM <- SHAPE_ASPECT_RELATIONSHIP -> datum feature in
  // the model, read the face list from the file text, then transfer each
  // face alone and match it by geometry.
  {
    const Handle(StepData_StepModel) m = Handle(StepData_StepModel)::DownCast(r.Reader().WS()->Model());
    std::map<std::string, size_t> bare;
    for (const auto &[letter, i] : seen)
      if (out[i].faces_a.empty()) bare[letter] = i;
    // Datum feature entity number -> letter.
    std::map<long, std::string> features;
    for (int e = 1; !bare.empty() && !m.IsNull() && e <= m->NbEntities(); e++) {
      Handle(StepRepr_ShapeAspectRelationship) rel = Handle(StepRepr_ShapeAspectRelationship)::DownCast(m->Value(e));
      if (rel.IsNull()) continue;
      Handle(StepDimTol_Datum) d = Handle(StepDimTol_Datum)::DownCast(rel->RelatedShapeAspect());
      if (d.IsNull() || d->Identification().IsNull() || rel->RelatingShapeAspect().IsNull()) continue;
      const std::string letter = d->Identification()->ToCString();
      if (!bare.count(letter)) continue;
      features[m->IdentLabel(rel->RelatingShapeAspect())] = letter;
      features[m->IdentLabel(d)] = letter;
    }
    std::map<std::string, std::vector<long>> face_numbers;
    if (!features.empty()) {
      std::ifstream file{std::string(path)};
      std::string text((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
      // Start of the `n`th top-level parameter (0-based) of a statement.
      auto param = [](const std::string &stmt, size_t open, size_t n) -> size_t {
        size_t p = open, commas = 0;
        int depth = 0;
        bool quoted = false;
        for (; p < stmt.size() && commas < n; p++) {
          const char c = stmt[p];
          if (c == '\'') quoted = !quoted;
          else if (!quoted && c == '(') depth++;
          else if (!quoted && c == ')') depth--;
          else if (!quoted && depth == 0 && c == ',') commas++;
        }
        return p;
      };
      // Usage entity, its definition parameter and its item parameter.
      const std::pair<std::string, std::pair<size_t, size_t>> usages[] = {
          {"ITEM_IDENTIFIED_REPRESENTATION_USAGE(", {2, 4}},
          {"GEOMETRIC_ITEM_SPECIFIC_USAGE(", {2, 4}},
      };
      for (const auto &[usage, slots] : usages) {
        size_t at = 0;
        while ((at = text.find(usage, at)) != std::string::npos) {
          const size_t stop = text.find(';', at);
          std::string stmt = text.substr(at, stop - at);
          at = stop;
          stmt.erase(std::remove_if(stmt.begin(), stmt.end(), [](char c) { return c == '\n' || c == '\r' || c == ' '; }),
                     stmt.end());
          const size_t p = param(stmt, usage.size(), slots.first);
          if (p >= stmt.size() || stmt[p] != '#') continue;
          const auto f = features.find(std::strtol(stmt.c_str() + p + 1, nullptr, 10));
          if (f == features.end()) continue;
          // The item: one face, or a set of them.
          for (size_t q = stmt.find('#', param(stmt, usage.size(), slots.second)); q != std::string::npos;
               q = stmt.find('#', q + 1))
            face_numbers[f->second].push_back(std::strtol(stmt.c_str() + q + 1, nullptr, 10));
        }
      }
    }
    if (!face_numbers.empty()) {
      std::map<long, Handle(Standard_Transient)> by_number;
      for (int e = 1; e <= m->NbEntities(); e++) by_number[m->IdentLabel(m->Value(e))] = m->Value(e);
      for (const auto &[letter, numbers] : face_numbers) {
        rust::Vec<uint32_t> faces;
        for (long n : numbers) {
          const auto ent = by_number.find(n);
          if (ent == by_number.end() || !r.ChangeReader().TransferEntity(ent->second)) continue;
          const TopoDS_Shape shape = r.ChangeReader().Shape(r.ChangeReader().NbShapes());
          for (TopExp_Explorer x(shape, TopAbs_FACE); x.More(); x.Next()) {
            const int f = finder.find(TopoDS::Face(x.Current()));
            if (f >= 0 && std::find(faces.begin(), faces.end(), static_cast<uint32_t>(f)) == faces.end())
              faces.push_back(static_cast<uint32_t>(f));
          }
        }
        if (!faces.empty()) {
          auto &it = out[bare[letter]];
          it.faces_a = faces;
          it.missing_faces = false;
        }
      }
    }
  }

  // Cameras as the file states them: OCCT's view objects take the
  // projection point as absolute, which loses where the camera is.
  struct Camera {
    std::string name;
    gp_Pnt origin;
    gp_Dir z, x;
    double eye = 0, width = 0, height = 0;
  };
  std::vector<Camera> cameras;
  const Handle(Interface_InterfaceModel) model = r.Reader().WS()->Model();
  const double scale = model.IsNull() ? 1.0 : length_scale(model);
  for (int i = 1; !model.IsNull() && i <= model->NbEntities(); i++) {
    Handle(StepVisual_CameraModelD3) c = Handle(StepVisual_CameraModelD3)::DownCast(model->Value(i));
    if (c.IsNull() || c->ViewReferenceSystem().IsNull() || c->PerspectiveOfVolume().IsNull()) continue;
    Handle(StepGeom_Axis2Placement3d) a = c->ViewReferenceSystem();
    Camera cam;
    cam.name = c->Name().IsNull() ? "" : c->Name()->ToCString();
    const auto &l = a->Location();
    cam.origin = gp_Pnt(l->CoordinatesValue(1) * scale, l->CoordinatesValue(2) * scale, l->CoordinatesValue(3) * scale);
    if (a->HasAxis()) cam.z = gp_Dir(a->Axis()->DirectionRatiosValue(1), a->Axis()->DirectionRatiosValue(2), a->Axis()->DirectionRatiosValue(3));
    if (a->HasRefDirection()) {
      gp_Vec x(a->RefDirection()->DirectionRatiosValue(1), a->RefDirection()->DirectionRatiosValue(2), a->RefDirection()->DirectionRatiosValue(3));
      x -= gp_Vec(cam.z) * x.Dot(gp_Vec(cam.z));
      cam.x = x.Magnitude() > 1e-9 ? gp_Dir(x) : cam.z.IsParallel(gp::DX(), 1e-6) ? gp::DY() : gp::DX();
    } else {
      cam.x = cam.z.IsParallel(gp::DX(), 1e-6) ? gp::DY() : gp::DX();
    }
    Handle(StepVisual_ViewVolume) vv = c->PerspectiveOfVolume();
    if (!vv->ProjectionPoint().IsNull() && vv->ProjectionPoint()->NbCoordinates() >= 3)
      cam.eye = vv->ProjectionPoint()->CoordinatesValue(3) * scale;
    if (!vv->ViewWindow().IsNull()) {
      cam.width = vv->ViewWindow()->SizeInX() * scale;
      cam.height = vv->ViewWindow()->SizeInY() * scale;
    }
    cameras.push_back(cam);
  }

  // Our semantic notes, matched to items by text position.
  for (int i = 1; !model.IsNull() && i <= model->NbEntities(); i++) {
    Handle(StepRepr_DescriptiveRepresentationItem) d =
        Handle(StepRepr_DescriptiveRepresentationItem)::DownCast(model->Value(i));
    if (d.IsNull() || d->Name().IsNull() || d->Description().IsNull()) continue;
    if (std::string(d->Name()->ToCString()) != "openforge") continue;
    const std::string body = d->Description()->ToCString();
    const size_t bar = body.find('|');
    if (bar == std::string::npos) continue;
    double x = 0, y = 0, z = 0;
    if (std::sscanf(body.c_str(), "%lf %lf %lf", &x, &y, &z) != 3) continue;
    for (auto &it : out) {
      if (it.text_at.size() != 3) continue;
      // Points come back through the file's units; compare in mm.
      const double d2 = std::pow(it.text_at[0] - x * scale, 2) + std::pow(it.text_at[1] - y * scale, 2) +
                        std::pow(it.text_at[2] - z * scale, 2);
      if (it.kind == DIMENSION && d2 < 1e-8 && std::string(it.name).rfind("openforge", 0) != 0) {
        it.name = body.substr(bar + 1);
        break;
      }
    }
  }

  StepPmiFile file;
  Handle(XCAFDoc_ViewTool) views = XCAFDoc_DocumentTool::ViewTool(doc->Main());
  TDF_LabelSequence view_labels;
  views->GetViewLabels(view_labels);
  for (int i = 1; i <= view_labels.Length(); i++) {
    Handle(XCAFDoc_View) a;
    if (!view_labels(i).FindAttribute(XCAFDoc_View::GetID(), a) || a->GetObject().IsNull()) continue;
    Handle(XCAFView_Object) o = a->GetObject();
    StepView v;
    Handle(TCollection_HAsciiString) n = o->Name();
    v.name = n.IsNull() ? "" : n->ToCString();
    // The camera: by name, else in file order.
    const Camera *cam = nullptr;
    for (const auto &c : cameras)
      if (!v.name.empty() && c.name == std::string(v.name)) cam = &c;
    if (!cam && static_cast<size_t>(i - 1) < cameras.size()) cam = &cameras[i - 1];
    if (!cam) continue;
    const double eye = cam->eye > 1e-9 ? cam->eye : std::max(cam->height, 100.0);
    const gp_Pnt position = cam->origin.Translated(gp_Vec(cam->z) * eye);
    v.position = vec3(position.XYZ());
    v.direction = vec3(cam->z.Reversed().XYZ());
    v.up = vec3(cam->z.Crossed(cam->x).XYZ());
    v.width = cam->width;
    v.height = cam->height;
    v.distance = eye;
    TDF_LabelSequence gdt;
    views->GetRefGDTLabel(view_labels(i), gdt);
    for (int k = 1; k <= gdt.Length(); k++) {
      auto f = index_of.find(gdt(k));
      if (f != index_of.end()) v.items.push_back(f->second);
    }
    file.views.push_back(std::move(v));
  }
  file.items = std::move(out);
  return file;
}

} // namespace ofk
