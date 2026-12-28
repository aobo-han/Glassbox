export default async function findBook(id) {
  const response = await fetch('./data/books.json');
  const catalog = await response.json();
  return catalog.find(book => book.id === id);
}
