// Association counts are local evidence, not metrics replayed across sessions.
export const foreignCounts=new WeakMap();
export function snapshotForeignCounts(snapshot){return foreignCounts.get(snapshot)||new Map()}
