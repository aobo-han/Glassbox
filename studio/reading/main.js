import findBook from './lib/books.js';
import {read, save} from './lib/storage.js';

const select = document.querySelector('#book');
const pages = document.querySelector('#pages');
const message = document.querySelector('output');
const meter = document.querySelector('progress');
const button = document.querySelector('button');

async function update(increment) {
  const id = select.value;
  button.disabled = true;
  try {
    const book = await findBook(id);
    if (!book) {
      message.textContent = '这本书暂时不在书目中';
      meter.value = 0;
      return;
    }
    const total = Math.min(book.pages, read(id) + increment);
    if (increment > 0) save(id, total);
    meter.value = Math.round(100 * total / book.pages);
    message.textContent = total + ' / ' + book.pages + ' 页 · ' +
      (total === book.pages ? '已读完' : '还剩 ' + (book.pages - total) + ' 页');
  } finally {
    button.disabled = false;
  }
}
select.addEventListener('change', () => update(0));
document.querySelector('form').addEventListener('submit', event => {
  event.preventDefault();
  return update(Number(pages.value));
});
update(0);
