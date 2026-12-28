export function read(id) {
  return Number(localStorage.getItem(id) || 0);
}
export function save(id, value) {
  localStorage.setItem(id, String(value));
}
