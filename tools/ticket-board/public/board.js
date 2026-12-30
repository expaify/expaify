const statuses = ['backlog', 'in_progress', 'blocked', 'done'];
const labels = { backlog: 'Backlog', in_progress: 'In progress', blocked: 'Blocked', done: 'Done' };
const board = document.querySelector('#board');
const connection = document.querySelector('#connection');
const cards = new Map();
const columns = new Map();
function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function age(date) {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(date)) / 1000));
  return seconds < 60 ? 'just now' : seconds < 3600 ? `${Math.floor(seconds / 60)}m ago` : seconds < 86400 ? `${Math.floor(seconds / 3600)}h ago` : `${Math.floor(seconds / 86400)}d ago`;
}
for (const status of statuses) {
  const section = el('section', undefined, `column ${status}`);
  const heading = el('h2', labels[status]);
  const count = el('span', '0', 'count');
  heading.append(count);
  const list = el('div', undefined, 'cards');
  section.append(heading, list);
  board.append(section);
  columns.set(status, { list, count });
}
async function loadHistory(card) {
  try {
    const response = await fetch(`/api/tickets/${encodeURIComponent(card.ticket.id)}`);
    if (!response.ok) throw new Error('Request failed');
    const ticket = await response.json();
    const description = el('p', ticket.description || 'No description provided.', 'description');
    const heading = el('h3', 'Change history');
    const list = el('ol', undefined, 'history');
    for (const entry of ticket.history) {
      const item = el('li');
      const time = el('time', new Date(entry.timestamp).toLocaleString());
      time.dateTime = entry.timestamp;
      item.append(time, el('strong', entry.field), el('p', `${entry.from === null ? '(unset)' : entry.from} → ${entry.to === null ? '(unset)' : entry.to}`));
      list.append(item);
    }
    card.body.replaceChildren(description, heading, list);
  } catch {
    card.body.replaceChildren(el('p', 'Could not load history. Retrying on the next update.', 'error'));
  }
}
function updateCard(ticket) {
  let card = cards.get(ticket.id);
  if (!card) {
    const node = el('details', undefined, 'card');
    const summary = el('summary');
    const body = el('div', 'Loading history…', 'detail');
    node.append(summary, body);
    card = { node, summary, body, ticket };
    node.addEventListener('toggle', () => { if (node.open) loadHistory(card); });
    cards.set(ticket.id, card);
  }
  card.ticket = ticket;
  const top = el('div', undefined, 'card-top');
  top.append(el('span', ticket.id, 'ticket-id'), el('span', ticket.priority, 'priority'));
  const meta = el('div', undefined, 'meta');
  meta.append(el('span', ticket.stage, 'stage'), el('span', ticket.role));
  const time = el('time', `Updated ${age(ticket.updated_at)}`, 'updated');
  time.dateTime = ticket.updated_at;
  time.title = new Date(ticket.updated_at).toLocaleString();
  card.summary.replaceChildren(top, el('h3', ticket.title), meta);
  if (ticket.worktree_path) card.summary.append(el('code', ticket.worktree_path, 'worktree'));
  card.summary.append(el('p', ticket.description || 'No description provided.', 'excerpt'), time);
  if (card.node.open) loadHistory(card);
  return card.node;
}
async function refresh() {
  try {
    const response = await fetch('/api/tickets');
    if (!response.ok) throw new Error('Request failed');
    const tickets = await response.json();
    for (const status of statuses) {
      const { list, count } = columns.get(status);
      const rows = tickets.filter(t => t.status === status).sort((a, b) => b.updated_at.localeCompare(a.updated_at) || a.id.localeCompare(b.id));
      count.textContent = rows.length;
      list.querySelector('.empty')?.remove();
      rows.forEach((ticket, index) => {
        const node = updateCard(ticket);
        if (list.children[index] !== node) list.insertBefore(node, list.children[index] ?? null);
      });
    }
    for (const [id, card] of cards) if (!tickets.some(t => t.id === id)) { card.node.remove(); cards.delete(id); }
    for (const { list } of columns.values()) if (!list.children.length) list.append(el('p', 'No tickets here yet.', 'empty'));
    connection.textContent = `Live · ${tickets.length} tickets · ${new Date().toLocaleTimeString()}`;
    connection.className = 'connected';
  } catch {
    connection.textContent = 'Disconnected · Showing last loaded tickets. Retrying…';
    connection.className = 'error';
  } finally { setTimeout(refresh, 2500); }
}
refresh();
