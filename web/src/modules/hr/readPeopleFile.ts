import type { BranchRow, Role } from '@contracts/api-types';

// Reads a list of people from a file chosen by the owner: CSV / TXT, Excel (.xlsx) or PDF.
// Everything happens in the browser: the file itself is never uploaded, only the rows the owner confirms.
//   A table with a header row (name, email, phone, role, branch) keeps every column.
//   Anything else (a PDF, a pasted list): every email address found becomes a row; the name comes from the address.

export interface PersonRow {
  fullName: string;
  email: string;
  phone?: string;
  role?: Role; // empty = the role chosen in the form
  branchId?: string;
}

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

const ROLE_WORDS: [RegExp, Role][] = [
  [/counter|agent|guichet/i, 'COUNTER_AGENT'],
  [/branch|manager|chef/i, 'BRANCH_MANAGER'],
  [/driver|chauffeur/i, 'DRIVER'],
  [/courier|livreur|coursier/i, 'COURIER'],
  [/fleet|flotte/i, 'FLEET_MANAGER'],
  [/hr|human|rh/i, 'HR_OFFICER'],
  [/account|compta/i, 'ACCOUNTANT'],
];
function roleOf(text: string): Role | undefined {
  const t = text.trim();
  if (!t) return undefined;
  return ROLE_WORDS.find(([re]) => re.test(t))?.[1];
}

// "jean.fotso@x.cm" → "Jean Fotso"
export function nameFromEmail(email: string): string {
  const words = email.split('@')[0].replace(/\d+/g, ' ').split(/[._\-+ ]+/).filter(Boolean);
  return words.map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(' ') || email;
}

function branchOf(text: string, branches: BranchRow[]): string | undefined {
  const t = text.trim().toLowerCase();
  if (!t) return undefined;
  return branches.find((b) => [b.name, b.city, `${b.city} · ${b.name}`, `${b.city} ${b.name}`].some((x) => x.toLowerCase() === t))?.id ?? branches.find((b) => t.includes(b.name.toLowerCase()))?.id;
}

// A table: find the columns by their header, else fall back to the emails found in it
function fromTable(table: string[][], branches: BranchRow[]): PersonRow[] {
  const header = (table[0] ?? []).map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => header.findIndex((h) => names.some((n) => h.includes(n)));
  const email = col('email', 'e-mail', 'mail');
  if (email < 0) return fromText(table.map((r) => r.join(' ')).join('\n'));
  const name = col('name', 'nom');
  const phone = col('phone', 'tel', 'téléphone', 'mobile');
  const role = col('role', 'rôle', 'job', 'poste');
  const branch = col('branch', 'agence', 'site', 'city', 'ville');
  return table
    .slice(1)
    .map((r) => {
      const mail = (r[email] ?? '').trim().toLowerCase();
      return {
        email: mail,
        fullName: (name >= 0 && r[name]?.trim()) || nameFromEmail(mail),
        phone: phone >= 0 ? r[phone]?.trim() || undefined : undefined,
        role: role >= 0 ? roleOf(r[role] ?? '') : undefined,
        branchId: branch >= 0 ? branchOf(r[branch] ?? '', branches) : undefined,
      };
    })
    .filter((p) => p.email);
}

function fromText(text: string): PersonRow[] {
  return [...new Set((text.match(EMAIL) ?? []).map((e) => e.toLowerCase()))].map((email) => ({ email, fullName: nameFromEmail(email) }));
}

// "a;b;c" or "a,b,c", with quotes
function parseCsv(text: string): string[][] {
  const sep = (text.split('\n')[0].match(/;/g)?.length ?? 0) > (text.split('\n')[0].match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows.filter((r) => r.some((x) => x.trim()));
}

async function pdfText(file: File): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  const pages: string[] = [];
  for (let p = 1; p <= Math.min(doc.numPages, 50); p++) {
    const content = await (await doc.getPage(p)).getTextContent();
    pages.push(content.items.map((it) => ('str' in it ? it.str : '')).join(' '));
  }
  return pages.join('\n');
}

export async function readPeopleFile(file: File, branches: BranchRow[]): Promise<PersonRow[]> {
  const name = file.name.toLowerCase();
  if (file.size > 5 * 1024 * 1024) throw new Error('The file is too big (5 MB max)');
  if (name.endsWith('.xlsx')) {
    const { default: readXlsx } = await import('read-excel-file');
    const rows = await readXlsx(file);
    return fromTable(rows.map((r) => r.map((c) => (c == null ? '' : String(c)))), branches);
  }
  if (name.endsWith('.pdf')) return fromText(await pdfText(file));
  if (name.endsWith('.csv') || name.endsWith('.txt')) return fromTable(parseCsv(await file.text()), branches);
  throw new Error('Choose a CSV, Excel (.xlsx) or PDF file');
}

// A ready-made file to fill in
export function templateCsv(): string {
  return 'name,email,phone,role,branch\nJean Fotso,jean.fotso@example.cm,677000001,Driver,Akwa\nCarine Ndoumbe,carine@example.cm,,Counter agent,Akwa\n';
}
