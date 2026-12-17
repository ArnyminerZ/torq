// i18n gate (Constitution V):
//  1. every key in the English reference locale exists in German (the only required translation) and vice versa;
//  2. every API error code the Go backend can return has a translation in the
//     errors namespace of en and de, so no raw codes ever reach the UI.
// Any other locale is optional: its missing keys, missing error codes and values
// identical to English (probably untranslated) are only reported as warnings, since
// the app falls back to English. Keys that are not in en are stale and fail for all, except extra plural forms
// (_few, _many, ...) of a key English has in _one/_other form.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const webRoot = join(import.meta.dirname, '..')
const localesDir = join(webRoot, 'src', 'i18n', 'locales')
const goRoot = join(webRoot, '..', 'internal')

function flatten(obj: unknown, prefix = ''): [string, string][] {
  if (obj === null || typeof obj !== 'object') return [[prefix, String(obj)]]
  return Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) => flatten(v, prefix ? `${prefix}.${k}` : k))
}

// namespace -> key -> value
function keys(locale: string): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>()
  for (const file of readdirSync(join(localesDir, locale))) {
    if (!file.endsWith('.json')) continue
    const data: unknown = JSON.parse(readFileSync(join(localesDir, locale, file), 'utf8'))
    out.set(file.replace(/\.json$/, ''), new Map(flatten(data).filter(([k]) => k)))
  }
  return out
}

// Languages may need plural forms English lacks (_zero, _two, _few, _many); they
// are not stale as long as English has the same key in some plural form.
const pluralSuffix = /_(zero|one|two|few|many|other)$/
function isExtraPlural(key: string, enKeys: Map<string, string>): boolean {
  if (!pluralSuffix.test(key)) return false
  const base = key.replace(pluralSuffix, '')
  return enKeys.has(`${base}_one`) || enKeys.has(`${base}_other`)
}

const problems: string[] = []
const warnings: string[] = []
const en = keys('en')
const others = new Map(readdirSync(localesDir).filter((l) => l !== 'en' && statSync(join(localesDir, l)).isDirectory()).map((l) => [l, keys(l)]))
if (!others.has('de')) problems.push('de: locale folder is missing')
const untranslated: string[] = []
for (const [loc, tr] of others) {
  const required = loc === 'de'
  const missing = required ? problems : warnings
  for (const [ns, enKeys] of en) {
    const trKeys = tr.get(ns)
    if (!trKeys) {
      missing.push(`${loc}: missing namespace ${ns}`)
      continue
    }
    for (const [k, v] of enKeys) {
      if (!trKeys.has(k)) missing.push(`${loc}: missing ${ns}:${k}`)
      else if (!required && trKeys.get(k) === v && /\p{L}{2}/u.test(v)) untranslated.push(`${loc}: same as en ${ns}:${k}`)
    }
    for (const k of trKeys.keys()) if (!enKeys.has(k) && !isExtraPlural(k, enKeys)) problems.push(`en: missing ${ns}:${k} (present in ${loc}, stale)`)
  }
  for (const ns of tr.keys()) if (!en.has(ns)) problems.push(`en: missing namespace ${ns} (present in ${loc})`)
}

// Collect error codes from Go sources: apperr constructors and Validation.Add/Check.
function goFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) return goFiles(p)
    return p.endsWith('.go') && !p.endsWith('_test.go') && !p.includes('/store/') && !p.includes('/db/') ? [p] : []
  })
}
// One pattern per call shape; the captured group is always the code.
const codePatterns = [
  /apperr\.\w+\("([^"]+)"/g, // apperr.Conflict("code", ...)
  /\bCode:\s*"([^"]+)"/g, // &apperr.Error{Code: "code"} / errorPayload{Code: "code"} (not BodyCode:)
  /\.Add\((?:\w+\s*\+\s*)?"[^"]*",\s*"([^"]+)"\)/g, // v.Add("field", "code"), also prefix+"field"
  /\.Check\([^\n]*?,\s*(?:\w+\s*\+\s*)?"[^"]*",\s*"([^"]+)"\)/g, // v.Check(cond, "field", "code"), also prefix+"field"
]
const codes = new Set<string>()
for (const file of goFiles(goRoot)) {
  const src = readFileSync(file, 'utf8')
  for (const re of codePatterns) for (const m of src.matchAll(re)) if (m[1]) codes.add(m[1])
}
for (const [locale, tr] of [['en', en], ...others] as const) {
  const errorKeys = tr.get('errors') ?? new Map<string, string>()
  const out = locale === 'en' || locale === 'de' ? problems : warnings
  for (const code of codes) if (!errorKeys.has(code)) out.push(`${locale}: errors:${code} missing (returned by the API)`)
}

// Warnings never fail the build. Untranslated values are only counted per locale
// (short words and names are often the same in two languages); the rest is listed.
if (warnings.length > 0) console.warn(`warning: ${warnings.length} key(s) missing in optional locales (English is shown instead):\n${warnings.join('\n')}\n`)
if (untranslated.length > 0) {
  const per = new Map<string, number>()
  for (const u of untranslated) per.set(u.split(':')[0]!, (per.get(u.split(':')[0]!) ?? 0) + 1)
  console.warn(`warning: values equal to English, maybe untranslated: ${[...per].map(([l, n]) => `${l} ${n}`).join(', ')}`)
  if (process.env.I18N_VERBOSE) console.warn(untranslated.join('\n'))
  else console.warn('(set I18N_VERBOSE=1 to list them)\n')
}

if (problems.length > 0) {
  console.error(problems.join('\n'))
  console.error(`\n${problems.length} i18n problem(s)`)
  process.exit(1)
}
let total = 0
for (const m of en.values()) total += m.size
console.log(`i18n OK: ${en.size} namespaces, ${total} keys in en, ${others.size} other locale(s) checked; ${codes.size} API error codes translated`)
