// Lightweight Reversible Undo / Redo Command Stack for Spatial Canvas (MIT)
// Tracks card transforms (move/resize/arrange/fold), engineering notes, and branch edits
// without retaining heavy immutable snapshots of unrelated code payloads.

export function createHistoryStack(limit = 64, onChange) {
  const undoStack = [];
  const redoStack = [];

  function notify() {
    onChange?.({
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
      undoLabel: undoStack.at(-1)?.label || '',
      redoLabel: redoStack.at(-1)?.label || '',
    });
  }

  return {
    push(entry) {
      // entry: { label, undo(), redo() }
      undoStack.push(entry);
      if (undoStack.length > limit) undoStack.shift();
      redoStack.length = 0;
      notify();
    },

    undo() {
      const entry = undoStack.pop();
      if (!entry) return null;
      entry.undo();
      redoStack.push(entry);
      notify();
      return entry.label;
    },

    redo() {
      const entry = redoStack.pop();
      if (!entry) return null;
      entry.redo();
      undoStack.push(entry);
      notify();
      return entry.label;
    },

    clear() {
      undoStack.length = 0;
      redoStack.length = 0;
      notify();
    },

    get canUndo() { return undoStack.length > 0; },
    get canRedo() { return redoStack.length > 0; },
  };
}
