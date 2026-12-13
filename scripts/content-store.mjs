import fs from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';

export const collections = {
  announcements: ['title', 'body', 'date'],
  milestones: ['title', 'summary', 'status', 'due'],
  resources: ['title', 'description', 'url', 'category'],
};

export function contentFile(root = process.cwd()) {
  return path.join(root, 'public', 'content', 'site.yaml');
}

export async function readContent(file = contentFile()) {
  const source = await fs.readFile(file, 'utf8');
  const content = YAML.parse(source);
  if (!content || typeof content !== 'object' || Array.isArray(content)) {
    throw new Error('Content YAML must contain a mapping.');
  }
  return { content, source };
}

export function validateUpdate({ collection, id, field, value, strikethrough }, content) {
  if (!Object.hasOwn(collections, collection)) throw new Error('Unknown collection.');
  if (typeof id !== 'string' || !id.trim()) throw new Error('id must be a non-empty string.');
  if (!collections[collection].includes(field)) throw new Error('Field is not editable in this collection.');
  if (typeof strikethrough !== 'boolean') throw new Error('strikethrough must be a boolean.');
  if (typeof value !== 'string') throw new Error('value must be a string.');
  if (collection === 'resources' && field === 'url') {
    const localOrPending = value === '' || /^#(?:home|milestones(?:\/m[1-5])?|guidelines(?:\/chapter-\d+)?|resources|course(?:\/(?:overview|registration|grading|viva))?|faq|updates)$/.test(value);
    if (!localOrPending) {
    let url;
    try { url = new URL(value); } catch { throw new Error('Resource URL must be a valid http(s) URL.'); }
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Resource URL must use http or https.');
    }
  }
  if (['due', 'date'].includes(field) && value !== '') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) throw new Error('Date must be empty or a valid YYYY-MM-DD date.');
  }
  if (field === 'status' && !['upcoming', 'open', 'completed'].includes(value)) throw new Error('Status must be upcoming, open, or completed.');
  const rows = content[collection];
  if (!Array.isArray(rows)) throw new Error(`Content is missing the ${collection} list.`);
  const item = rows.find((row) => row?.id === id);
  if (!item) throw new Error(`No ${collection} item has id ${id}.`);
  return item;
}

export async function updateContent(input, { file = contentFile(), date = new Date().toISOString().slice(0, 10) } = {}) {
  const { content } = await readContent(file);
  const item = validateUpdate(input, content);
  if (!Array.isArray(item.history)) item.history = [];
  if (input.strikethrough) item.history.push({ field: input.field, value: item[input.field] ?? '', date });
  item[input.field] = input.value;
  const serialized = YAML.stringify(content);
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(temp, serialized, { encoding: 'utf8', flag: 'wx' });
    await fs.rename(temp, file);
  } catch (error) {
    await fs.unlink(temp).catch((cleanupError) => { if (cleanupError.code !== 'ENOENT') throw cleanupError; });
    throw error;
  }
  return content;
}
