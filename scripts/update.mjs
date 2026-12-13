import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { updateContent, collections } from './content-store.mjs';

function option(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const input = { collection: option('collection'), id: option('id'), field: option('field'), value: option('value') };
if (Object.values(input).some((value) => value === undefined)) {
  console.error('Usage: node scripts/update.mjs --collection <name> --id <id> --field <field> --value <value>');
  process.exit(2);
}
if (!Object.hasOwn(collections, input.collection) || !collections[input.collection].includes(input.field)) {
  console.error('Unknown collection or non-editable field.');
  process.exit(2);
}
const rl = readline.createInterface({ input: stdin, output: stdout });
let answer;
try {
  answer = (await rl.question('Do you want to add a strikethrough? ')).trim().toLowerCase();
} finally { rl.close(); }
if (answer !== 'yes' && answer !== 'no') {
  console.error('Please answer exactly yes or no. No update was made.');
  process.exit(2);
}
try {
  await updateContent({ ...input, strikethrough: answer === 'yes' });
  console.log('Content updated.');
} catch (error) {
  console.error(`Update failed: ${error.message}`);
  process.exit(1);
}
