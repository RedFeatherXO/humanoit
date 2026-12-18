// Pose version per positions buffer, for the once-per-frame collider
// shortcut in clothing/cloth-contact.js. The body solver reuses its
// output arrays and garments ask for the skin tree several times per
// posed frame; without a version each repeat rescans every vertex
// (~74k) just to learn nothing moved. Keyed by the buffer itself, not
// the frame object, so spread copies of a frame share the counter of
// the array they actually read. Contract: whoever rewrites a
// registered positions buffer in place bumps its version (body
// evaluate finish, dynamics finishPatch, motion preview apply).
// Buffers nobody registers have no version and keep the full scan.
const versions=new WeakMap()
export function bumpPositionsVersion(positions){
  versions.set(positions,(versions.get(positions)??0)+1)
}
export function positionsVersion(positions){
  return versions.get(positions)
}
