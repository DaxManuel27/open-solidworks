//! Component appearance overrides. An override colours the whole component
//! over whatever its own file shows.

use std::collections::{BTreeSet, HashMap};

use of_model::appearance::Appearance;

use crate::{AssemblyDocument, Instance, Loaded};

/// The override on the innermost of `component` and its parents that has one.
fn nearest<'a>(doc: &'a AssemblyDocument, component: &[String]) -> Option<&'a Appearance> {
    doc.overrides
        .iter()
        .filter(|o| component.starts_with(&o.component))
        .filter_map(|o| Some((o.component.len(), o.appearance.as_ref()?)))
        .max_by_key(|(depth, _)| *depth)
        .map(|(_, a)| a)
}

/// The override each part instance shows, by instance key; parts showing
/// their own appearances are left out. This assembly's overrides beat those
/// saved in its subassemblies, outermost first.
pub fn overrides(
    doc: &AssemblyDocument,
    instances: &[Instance],
) -> HashMap<Vec<String>, Appearance> {
    let subassemblies: HashMap<&[String], &AssemblyDocument> = instances
        .iter()
        .filter_map(|i| match &i.loaded {
            Loaded::Assembly(a) if !a.doc.overrides.is_empty() => Some((&i.key[..], &a.doc)),
            _ => None,
        })
        .collect();
    instances
        .iter()
        .filter(|i| i.part().is_some())
        .filter_map(|i| {
            let shown = nearest(doc, &i.key).or_else(|| {
                (1..i.key.len()).find_map(|depth| {
                    let (parent, rest) = i.key.split_at(depth);
                    nearest(subassemblies.get(parent)?, rest)
                })
            })?;
            Some((i.key.clone(), shown.clone()))
        })
        .collect()
}

/// IDs of the stored images this assembly's overrides and scene use.
pub fn used_textures(doc: &AssemblyDocument) -> BTreeSet<String> {
    doc.overrides
        .iter()
        .filter_map(|o| o.appearance.as_ref())
        .flat_map(Appearance::stored)
        .chain(doc.display.stored_image())
        .map(str::to_string)
        .collect()
}

/// Drop stored images nothing uses, as saving does.
pub fn prune_textures(doc: &mut AssemblyDocument) {
    let used = used_textures(doc);
    doc.textures.retain(|id, _| used.contains(id));
}

/// Drop the overrides of instances that `gone` holds for the top-level key
/// of, and the images only they used.
pub fn drop_overrides(doc: &mut AssemblyDocument, gone: impl Fn(&str) -> bool) {
    let was = used_textures(doc);
    doc.overrides
        .retain(|o| o.component.first().is_none_or(|k| !gone(k)));
    release_textures(doc, &was);
}

/// Drop stored images that were in use (`was`, from [`used_textures`] before
/// an edit) and aren't now.
pub fn release_textures(doc: &mut AssemblyDocument, was: &BTreeSet<String>) {
    let used = used_textures(doc);
    doc.textures
        .retain(|id, _| used.contains(id) || !was.contains(id));
}
