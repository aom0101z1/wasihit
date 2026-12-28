// The report as one self-contained HTML page, for --report <file>.
//
// The page loads nothing: no script, no font, no image, no request of any kind. A
// Content-Security-Policy in the page itself tells the browser to refuse them, so the
// report stays as offline as the tool. Sections open and close with the browser's own
// <details> element. Paths are shown from ~, as in the terminal, so the file can be shared
// without the user name in it.
//
// The frame of the page is available in English and Spanish. The description of each
// incident comes from the feed, the detail of each inventory line from the collectors and
// the description of each credential store (and how to replace it) from the catalogue, and
// those are in English.

import { KINDS, KIND_ORDER, FLAGS } from '../inventory/model.mjs';
import { countRunners } from '../inventory/summary.mjs';
import { STATUS_ORDER, newestFirst } from '../checks/index.mjs';
import { GROUPS, GROUP_ORDER } from '../reach/index.mjs';
import { TIERS } from '../recover/rotate.mjs';
import { PLAN, sayStep } from '../recover/words.mjs';
import { minute, printablePage, REPORT_MARK } from '../util/format.mjs';
import { describeItem } from './text.mjs';

export const LANGUAGES = ['en', 'es'];

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const n1 = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const TEXT = {
  en: {
    title: 'wasihit report',
    tagline: 'Was I hit? A check of this machine against known attacks on AI coding agents.',
    promises: ['Read-only: nothing on this machine was changed', 'Offline: nothing was sent anywhere', 'No password or key is shown'],
    nav: ['Result', 'Incidents', 'Reach', 'Inventory'],
    bannerHit: (n) => `${n1(n, 'check', 'checks')} found a problem that needs action now`,
    bannerExposed: (n) => `${n1(n, 'check', 'checks')} found something at risk`,
    bannerUnknown: (n) => `${n1(n, 'check', 'checks')} could not finish`,
    bannerClear: (n) => `No sign of the ${n1(n, 'known incident', 'known incidents')} checked`,
    bannerClearSetup: (n) => `Nothing at risk in the ${n1(n, 'check', 'checks')} of your own setup`,
    bannerSetup: (n) => `${n1(n, 'check', 'checks')} of your own setup: nothing at risk`,
    bannerNotes: (n) => `${n1(n, 'check', 'checks')} left a note worth reading.`,
    bannerSub: (when, agents) => `Checked ${when} · ${agents}`,
    found: 'found',
    notFound: 'not found',
    tiles: ['items loaded by your coding agents and editors', 'programs started under your account', 'of those can change without you choosing it', 'project folders examined'],
    incidents: 'Was I hit?',
    status: { hit: 'Hit', exposed: 'At risk', note: 'Note', unknown: 'Unknown', clear: 'Clear' },
    reported: 'reported',
    standing: 'standing check',
    findings: 'What was found',
    more: (n) => `…and ${n} more in this file`,
    remote: 'repository remote',
    whatToDo: 'What to do now',
    coverage: 'What was checked, and what was not',
    checked: 'Checked',
    notCovered: 'Not covered',
    note: 'Note',
    sources: 'Sources',
    clearMeans: 'A clear result means none of the known indicators were found. It is not proof that a machine is clean.',
    inventory: 'What your coding agents load',
    inventoryLead: 'Everything found in the places where coding agents and editors keep what they load. Open a group to see its items.',
    onThisMachine: (name) => `${name}: on this machine`,
    project: (p) => `Project ${p}`,
    items: (n) => n1(n, 'item', 'items'),
    nothing: 'Nothing found.',
    unreadable: (n) => `${n1(n, 'file', 'files')} could not be read.`,
    footer: (version, when) => `Written by wasihit ${version} on ${when}, because it was run with --report. It is the only file wasihit wrote.`,
    englishNote: '',
    kinds: KINDS,
    flags: FLAGS,
    reach: 'What one of them could take',
    reachWho: (r) =>
      r.total
        ? `${n1(r.total, 'program starts', 'programs start')} on this machine under your account, through your coding agents and editors: ${r.parts.map((p) => n1(p.n, p.one, p.many)).join(', ')}.`
        : 'Your coding agents and editors start no program of their own on this machine.',
    reachFloating: (n) => `${n} of them can change without you choosing it: not pinned to a version, or kept up to date automatically.`,
    reachWhy: 'Each one runs with your own access to files. If one is malicious, or is replaced by a malicious update, this is what it can read.',
    reachTiles: ['can be used as they are', 'protected by a passphrase, a password or the system', 'places examined'],
    reachNothing: (n) => `Nothing found in the ${n} places where developer tools usually keep credentials.`,
    reachNote: 'Files were read only to count what is in them. Nothing was copied, and no key or password is shown. This list is not a finding against you: it is what there would be to lose.',
    protectedTag: 'protected',
    itCould: 'It could',
    toDo: 'To do',
    inTheWay: 'What stands in the way, and what this does not cover',
    groups: GROUPS,
    parts: null,
  },
  es: {
    title: 'Informe de wasihit',
    tagline: '¿Me afectó? Una revisión de este equipo frente a ataques conocidos contra agentes de IA para programar.',
    promises: ['Solo lectura: no se cambió nada en este equipo', 'Sin conexión: no se envió nada a ningún lugar', 'No se muestra ninguna contraseña ni clave'],
    nav: ['Resultado', 'Incidentes', 'Alcance', 'Inventario'],
    bannerHit: (n) => `${n1(n, 'comprobación encontró', 'comprobaciones encontraron')} un problema que requiere actuar ahora`,
    bannerExposed: (n) => `${n1(n, 'comprobación encontró', 'comprobaciones encontraron')} algo en riesgo`,
    bannerUnknown: (n) => `${n1(n, 'comprobación no pudo', 'comprobaciones no pudieron')} terminar`,
    bannerClear: (n) => `Sin señales ${n === 1 ? 'del incidente conocido' : `de los ${n} incidentes conocidos`}`,
    bannerClearSetup: (n) => `Nada en riesgo en ${n === 1 ? 'la revisión' : `las ${n} revisiones`} de tu propia configuración`,
    bannerSetup: (n) => `${n1(n, 'revisión', 'revisiones')} de tu propia configuración: nada en riesgo`,
    bannerNotes: (n) => `${n1(n, 'comprobación dejó', 'comprobaciones dejaron')} una nota que conviene leer.`,
    bannerSub: (when, agents) => `Revisado el ${when} · ${agents}`,
    found: 'encontrado',
    notFound: 'no encontrado',
    tiles: ['elementos que cargan tus agentes de IA y editores', 'programas que se inician con tu cuenta', 'de esos pueden cambiar sin que tú lo decidas', 'carpetas de proyecto revisadas'],
    incidents: '¿Me afectó?',
    status: { hit: 'Afectado', exposed: 'En riesgo', note: 'Nota', unknown: 'Sin determinar', clear: 'Limpio' },
    reported: 'reportado',
    standing: 'revisión permanente',
    findings: 'Qué se encontró',
    more: (n) => `…y ${n} más en este archivo`,
    remote: 'repositorio remoto',
    whatToDo: 'Qué hacer ahora',
    coverage: 'Qué se revisó y qué no',
    checked: 'Revisado',
    notCovered: 'No cubierto',
    note: 'Nota',
    sources: 'Fuentes',
    clearMeans: '«Limpio» significa que no se encontró ninguno de los indicadores conocidos. No es una prueba de que el equipo esté libre de todo.',
    inventory: 'Qué cargan tus agentes de IA',
    inventoryLead: 'Todo lo encontrado en los lugares donde los agentes y editores guardan lo que cargan. Abre un grupo para ver sus elementos.',
    onThisMachine: (name) => `${name}: en este equipo`,
    project: (p) => `Proyecto ${p}`,
    items: (n) => n1(n, 'elemento', 'elementos'),
    nothing: 'No se encontró nada.',
    unreadable: (n) => `${n1(n, 'archivo no se pudo', 'archivos no se pudieron')} leer.`,
    footer: (version, when) => `Escrito por wasihit ${version} el ${when}, porque se ejecutó con --report. Es el único archivo que wasihit escribió.`,
    englishNote: 'La descripción de cada incidente, el detalle de cada llave y el de cada elemento del inventario están en inglés.',
    reach: 'Qué podría llevarse uno de ellos',
    reachWho: (r, parts) =>
      r.total
        ? `${n1(r.total, 'programa se inicia', 'programas se inician')} en este equipo con tu cuenta, a través de tus agentes y editores: ${r.parts.map((p) => n1(p.n, ...(parts[p.one] ?? [p.one, p.many]))).join(', ')}.`
        : 'Tus agentes y editores no inician ningún programa propio en este equipo.',
    reachFloating: (n) => `${n} de ellos pueden cambiar sin que tú lo decidas: no están fijados a una versión, o se actualizan solos.`,
    reachWhy: 'Cada uno se ejecuta con tu mismo acceso a los archivos. Si uno es malicioso, o una actualización maliciosa lo reemplaza, esto es lo que puede leer.',
    reachTiles: ['se pueden usar tal como están', 'protegidos por una frase de paso, una contraseña o el sistema', 'lugares revisados'],
    reachNothing: (n) => `No se encontró nada en los ${n} lugares donde las herramientas de desarrollo suelen guardar credenciales.`,
    reachNote: 'Los archivos se leyeron solo para contar lo que contienen. No se copió nada y no se muestra ninguna clave ni contraseña. Esta lista no es un hallazgo en tu contra: es lo que habría para perder.',
    protectedTag: 'protegido',
    itCould: 'Podría',
    toDo: 'Qué hacer',
    inTheWay: 'Qué se interpone, y qué no cubre esta lista',
    groups: {
      code: 'Código y servidores',
      cloud: 'Cuentas de nube y hosting',
      publish: 'Publicación de paquetes',
      ai: 'Cuentas de IA',
      data: 'Bases de datos',
      plain: 'Escrito o guardado en texto plano',
      browser: 'Navegadores y billeteras',
    },
    parts: {
      'MCP server': ['servidor MCP', 'servidores MCP'],
      hook: ['hook', 'hooks'],
      'setting that runs a command': ['ajuste que ejecuta un comando', 'ajustes que ejecutan un comando'],
      'plugin or workflow program': ['programa de un plugin o flujo de trabajo', 'programas de plugins y flujos de trabajo'],
      'editor extension': ['extensión del editor', 'extensiones del editor'],
    },
    kinds: {
      'settings-file': 'Archivos de configuración',
      hook: 'Hooks',
      'exec-setting': 'Ajustes que ejecutan un comando',
      'mcp-server': 'Servidores MCP',
      plugin: 'Plugins',
      marketplace: 'Marketplaces de plugins',
      skill: 'Skills',
      command: 'Comandos',
      subagent: 'Subagentes',
      workflow: 'Scripts de flujo de trabajo',
      instructions: 'Archivos de instrucciones y reglas',
      extension: 'Extensiones del editor',
      'lsp-server': 'Servidores de lenguaje',
      monitor: 'Monitores de plugins',
      'plugin-bin': 'Ejecutables de plugins',
      'credential-file': 'Archivos de credenciales',
    },
    flags: {
      'sends-data': 'envía datos a una URL',
      'has-scripts': 'contiene scripts o programas',
      'has-binaries': 'contiene programas compilados',
      'declares-hooks': 'declara sus propios hooks',
      'hidden-characters': 'contiene caracteres invisibles',
      'inline-secret': 'tiene una credencial escrita en su configuración',
      'auto-update': 'se actualiza solo',
      'bypass-permissions': 'desactiva las preguntas de permiso',
      'skips-danger-prompt': 'omite la advertencia del modo sin permisos',
      'auto-approves-project-mcp': 'aprueba todo servidor MCP que declare un proyecto',
      'broad-shell-rule': 'permite cualquier comando sin preguntar',
      'auto-approves-all-mcp-tools': 'ejecuta cualquier herramienta MCP sin preguntar',
      'sandbox-off': 'desactiva el entorno aislado',
      'custom-extension-gallery': 'las extensiones vienen de un marketplace distinto al habitual',
      'links-outside': 'contiene un enlace que apunta fuera de su carpeta',
      'folder-trust-off': 'carga la configuración de un proyecto sin preguntar si la carpeta es de confianza',
      'trusted-server': 'sus herramientas se ejecutan sin preguntar',
      'untrusted-project': 'está en un proyecto que este agente no tiene marcado como de confianza, así que no se carga',
      'not-in-settings': 'cargado por el editor sin estar en su configuración de MCP',
      'not-registered': 'está en disco pero no en la lista de extensiones instaladas del editor',
      'pending-removal': 'marcado por el editor para eliminarse',
      disabled: 'instalado pero desactivado',
    },
  },
};

const ICON = {
  shield: '<path d="M12 3l8 3v6c0 4.500-3.200 8-8 9-4.800-1-8-4.500-8-9V6l8-3z"/>',
  check: '<path d="M5 12.500l4.500 4.500L19 7.500"/>',
  alert: '<path d="M12 4l9 16H3L12 4z"/><path d="M12 10v4M12 17.500h.010"/>',
  question: '<circle cx="12" cy="12" r="9"/><path d="M9.500 9.500a2.500 2.500 0 114 2c-.800.600-1.500 1.100-1.500 2M12 17h.010"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.010"/>',
};
const icon = (name, size = 18) =>
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON[name]}</svg>`;
const STATUS_ICON = { hit: 'alert', exposed: 'alert', note: 'info', unknown: 'question', clear: 'check' };

const CSS = `
:root{color-scheme:dark;--bg:#0F1419;--panel:#171D24;--line:#232C36;--text:#E6EAF0;--soft:#B4BFCB;--quiet:#9AA7B4;--link:#7DD3FC;
--ok:#4ADE80;--ok-bg:#12301F;--ok-line:#1F5A36;--warn:#FCD34D;--warn-bg:#33290F;--warn-line:#6B5412;--bad:#FCA5A5;--bad-bg:#3A1518;--bad-line:#7F1D1D;--calm-bg:#1B232C}
@media (prefers-color-scheme:light){:root{color-scheme:light;--bg:#F6F7F9;--panel:#FFFFFF;--line:#D9DEE5;--text:#111820;--soft:#3D4855;--quiet:#5A6675;--link:#075985;
--ok:#15803D;--ok-bg:#E7F6EC;--ok-line:#A7D9B8;--warn:#92400E;--warn-bg:#FEF3C7;--warn-line:#E8C766;--bad:#B91C1C;--bad-bg:#FDE8E8;--bad-line:#F1AEAE;--calm-bg:#EEF1F5}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
a{color:var(--link)}
code{font:13px/1.5 ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;overflow-wrap:anywhere}
.page{max-width:1040px;margin:0 auto;padding:28px 20px 48px;display:flex;flex-direction:column;gap:20px}
header.top{display:flex;flex-wrap:wrap;align-items:center;gap:12px 24px}
.brand{display:flex;align-items:center;gap:10px;font-size:22px;font-weight:700;color:var(--text)}
.brand svg{color:var(--ok)}
.tagline{flex:1 1 320px;margin:0;color:var(--soft)}
nav{display:flex;gap:8px}
nav a{padding:8px 14px;border:1px solid var(--line);border-radius:10px;text-decoration:none;color:var(--text);background:var(--panel);font-weight:500}
.promises{display:flex;flex-wrap:wrap;gap:8px 20px;margin:0;padding:0;list-style:none;color:var(--soft);font-size:13px}
.promises li{display:flex;align-items:center;gap:6px}
.promises svg{color:var(--ok)}
.banner{display:flex;flex-wrap:wrap;align-items:center;gap:18px;padding:24px 26px;border-radius:16px;border:1px solid}
.banner .disc{width:56px;height:56px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:var(--bg)}
.banner h1{margin:0;font-size:28px;line-height:1.2;font-weight:650}
.banner p{margin:6px 0 0;color:var(--soft)}
.banner>div:last-child{flex:1 1 320px}
.is-clear{background:var(--ok-bg);border-color:var(--ok-line)}.is-clear .disc{background:var(--ok)}
.is-exposed{background:var(--warn-bg);border-color:var(--warn-line)}.is-exposed .disc{background:var(--warn)}
.is-hit{background:var(--bad-bg);border-color:var(--bad-line)}.is-hit .disc{background:var(--bad)}
.is-unknown,.is-note{background:var(--calm-bg);border-color:var(--line)}.is-unknown .disc,.is-note .disc{background:var(--quiet)}
.tiles{display:flex;flex-wrap:wrap;gap:14px}
.tile{flex:1 1 170px;background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:16px 18px}
.tile b{display:block;font-size:32px;line-height:1.15;font-weight:650}
.tile span{color:var(--soft);font-size:14px}
.tile.warn b{color:var(--warn)}
h2{margin:10px 0 0;font-size:14px;letter-spacing:.04em;text-transform:uppercase;color:var(--quiet)}
.lead{margin:0;color:var(--soft)}
.card{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:18px 20px;display:flex;flex-direction:column;gap:10px}
.card.hit{border-color:var(--bad-line)}.card.exposed{border-color:var(--warn-line)}
.card-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px}
.card-head h3{flex:1 1 320px;margin:0;font-size:17px;font-weight:600}
.when{color:var(--quiet);font-size:13px}
.pill{display:inline-flex;align-items:center;gap:6px;padding:4px 12px;border-radius:999px;font-size:13px;font-weight:600;white-space:nowrap}
.pill.clear{color:var(--ok);background:var(--ok-bg)}.pill.exposed{color:var(--warn);background:var(--warn-bg)}.pill.hit{color:var(--bad);background:var(--bad-bg)}
.pill.note,.pill.unknown{color:var(--soft);background:var(--calm-bg)}
.card p{margin:0}
.headline{font-weight:500}
.summary{color:var(--soft)}
h4{margin:8px 0 0;font-size:14px;font-weight:600}
ul.findings{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:10px}
ul.findings li{padding:10px 12px;border-radius:10px;background:var(--calm-bg);border-left:4px solid var(--quiet)}
ul.findings li.critical{border-left-color:var(--bad)}ul.findings li.warning{border-left-color:var(--warn)}
ul.findings .what{font-weight:600}
ul.findings .detail{color:var(--soft);font-size:14px}
ul.findings code{display:block}
ol.steps{margin:0;padding-left:22px;display:flex;flex-direction:column;gap:6px}
details{border-top:1px solid var(--line);padding-top:8px}
summary{cursor:pointer;color:var(--soft);font-weight:500}
details .body{margin-top:8px;display:flex;flex-direction:column;gap:6px;color:var(--soft);font-size:14px}
details .body p{margin:0}
.sources{font-size:13px;color:var(--quiet);overflow-wrap:anywhere}
.group{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:4px 18px}
.group>details{border-top:0;padding:10px 0}
.group summary{display:flex;align-items:center;gap:10px;color:var(--text);font-weight:600}
.group summary{list-style:none}.group summary::-webkit-details-marker{display:none}
.group summary::before{content:"\\25B8";color:var(--quiet);width:12px}
.group details[open]>summary::before{content:"\\25BE"}
.group summary .count{margin-left:auto;color:var(--quiet);font-weight:400;font-size:13px}
.kind{margin:14px 0 6px;font-size:13px;color:var(--quiet);font-weight:600}
ul.items{margin:0;padding:0;list-style:none}
ul.items li{padding:8px 0;border-top:1px solid var(--line)}
.item-name{font-weight:500;overflow-wrap:anywhere}
.item-extra{color:var(--quiet);font-weight:400}
.item-tags{color:var(--quiet);font-size:13px;overflow-wrap:anywhere}
.flag{color:var(--warn)}
.where{color:var(--quiet);font-weight:400;font-size:13px;overflow-wrap:anywhere}
.tag{color:var(--ok);font-weight:500;font-size:13px}
ul.findings li.open{border-left-color:var(--warn)}ul.findings li.guarded{border-left-color:var(--ok)}
.todo{font-size:14px}
.cmd{display:block;margin:4px 0 6px;padding:8px 10px;border-radius:8px;background:var(--bg);border:1px solid var(--line);white-space:pre-wrap;-webkit-user-select:all;user-select:all}
.left{margin:6px 0 0;color:var(--soft);font-size:14px}
footer{color:var(--quiet);font-size:13px;display:flex;flex-direction:column;gap:6px}
footer p{margin:0}
@media print{nav{display:none}details>.body,details>ul{display:block}}
`;

function overall(results) {
  const count = (s) => results.filter((r) => r.status === s).length;
  const hits = count('hit');
  const exposed = count('exposed');
  const unknown = count('unknown');
  if (hits) return { status: 'hit', n: hits };
  if (exposed) return { status: 'exposed', n: exposed };
  if (unknown) return { status: 'unknown', n: unknown };
  const incidents = results.filter((r) => r.kind === 'campaign').length;
  return { status: 'clear', n: incidents, setup: results.length - incidents, notes: count('note') };
}

function reachSection(reach, env, t) {
  const r = reach.runners;
  const out = [`<h2 id="reach">${esc(t.reach)}</h2>`];
  out.push(`<p class="lead">${esc(t.reachWho(r, t.parts))}${r.floating ? ` ${esc(t.reachFloating(r.floating))}` : ''} ${esc(t.reachWhy)}</p>`);
  const tiles = [
    [reach.open, reach.open ? 'warn' : ''],
    [reach.guarded, ''],
    [reach.places, ''],
  ];
  out.push(`<div class="tiles">${tiles.map(([n, cls], i) => `<div class="tile${cls ? ` ${cls}` : ''}"><b>${n}</b><span>${esc(t.reachTiles[i])}</span></div>`).join('')}</div>`);
  if (reach.stores.length === 0) out.push(`<p class="lead">${esc(t.reachNothing(reach.places))}</p>`);
  for (const group of GROUP_ORDER) {
    const stores = reach.stores.filter((s) => s.group === group);
    if (stores.length === 0) continue;
    out.push(`<article class="card"><div class="card-head"><h3>${esc(t.groups[group] ?? GROUPS[group])}</h3></div><ul class="findings">`);
    for (const s of stores) {
      out.push(
        `<li class="${s.level === 'open' ? 'open' : 'guarded'}"><div class="what">${esc(s.name)}${s.path ? ` <span class="where">${esc(env.display(s.path))}</span>` : ''}` +
          `${s.level === 'guarded' ? ` <span class="tag">${esc(t.protectedTag)}</span>` : ''}</div>`,
      );
      out.push(`<div class="detail">${esc(env.displayText(s.what))}</div>`);
      for (const l of s.lines ?? []) out.push(`<code>${esc(env.displayText(l))}</code>`);
      out.push(`<div class="detail">${esc(t.itCould)}: ${esc(s.can)}.</div>`);
      out.push(`<div class="todo"><b>${esc(t.toDo)}:</b> ${esc(s.fix)}</div></li>`);
    }
    out.push('</ul></article>');
  }
  out.push(`<p class="lead">${esc(t.reachNote)}</p>`);
  const body = [...reach.boundaries.map((b) => `<p>${esc(b)}</p>`), ...reach.limits.map((l) => `<p><b>${esc(t.notCovered)}:</b> ${esc(l)}</p>`)];
  if (reach.boundaries.length) {
    body.push(`<p class="sources">${esc(t.sources)}: ${reach.sources.map((s) => `<a href="${esc(s.url)}" rel="noopener noreferrer">${esc(s.title)}</a>`).join(' · ')}</p>`);
  }
  out.push(`<div class="group"><details><summary>${esc(t.inTheWay)}</summary><div class="body">${body.join('')}</div></details></div>`);
  return out.join('\n');
}

/**
 * The recovery plan: the keys to change and how to remove what was found. The steps of each
 * incident are in its own card above, so they are not repeated here. A command sits in a
 * box of its own that one click selects whole, since this page runs no script to copy it.
 */
function planSection(plan, env, lang) {
  const p = PLAN[lang] ?? PLAN.en;
  const tierWords = (id) => {
    const def = TIERS.find((x) => x.id === id);
    const own = p.tiers?.[id];
    return own ? { title: own[0], why: own[1] } : { title: def.title, why: def.why };
  };
  const out = [`<h2 id="plan">${esc(p.title)}</h2>`, `<p class="lead">${esc(p.leadReport)}</p>`];
  if (plan.unknown) out.push(`<p class="lead">${esc(p.couldNotFinish(plan.unknown))}</p>`);

  const k = plan.keys;
  out.push(`<article class="card"><div class="card-head"><h3>${esc(p.keysTitle)}</h3>${k && k.found ? `<span class="when">${esc(p.keysCount(k))}</span>` : ''}</div>`);
  if (!k) out.push(`<p class="summary">${esc(p.keysSkipped)}</p>`);
  else if (k.found === 0) out.push(`<p class="summary">${esc(p.keysNone(k.placesExamined))}</p>`);
  else {
    out.push(`<p class="summary">${esc(p.keysLead)}</p>`);
    for (const tier of k.tiers) {
      const w = tierWords(tier.id);
      out.push(`<h4>${esc(w.title)}</h4><p class="summary">${esc(w.why)}</p><ul class="findings">`);
      for (const s of tier.stores) {
        out.push(
          `<li class="${s.level === 'open' ? 'open' : 'guarded'}"><div class="what">${esc(s.name)}${s.path ? ` <span class="where">${esc(env.display(s.path))}</span>` : ''}` +
            `${s.level === 'open' ? '' : ` <span class="tag">${esc(p.protectedTag)}</span>`}</div>`,
        );
        out.push(`<div class="detail">${esc(env.displayText(s.what))}</div>`);
        for (const l of s.lines) out.push(`<code>${esc(env.displayText(l))}</code>`);
        out.push(`<div class="todo">${esc(s.how)}</div></li>`);
      }
      out.push('</ul>');
    }
  }
  out.push('</article>');

  out.push(`<article class="card"><div class="card-head"><h3>${esc(p.removeTitle)}</h3></div>`);
  if (plan.remove.length === 0) out.push(`<p class="summary">${esc(p.removeNone)}</p>`);
  else {
    out.push(`<p class="summary">${esc(p.removeLead(plan.shell))}</p>`);
    const entry = (e, withSteps) => {
      const lines = [`<li class="${esc(e.level)}"><div class="what">${esc(e.target ? env.display(e.target) : env.displayText(e.findings[0]))}</div>`];
      for (const f of e.findings) lines.push(`<div class="detail">${esc(env.displayText(f))}</div>`);
      if (withSteps) {
        for (const s of e.steps) {
          lines.push(`<div class="todo">${esc(sayStep(s, lang))}</div>`);
          if (s.command) lines.push(`<code class="cmd">${esc(s.command)}</code>`);
        }
      }
      lines.push('</li>');
      return lines.join('');
    };
    const own = plan.remove.filter((e) => !e.left);
    const left = plan.remove.filter((e) => e.left);
    if (own.length) out.push(`<ul class="findings">${own.map((e) => entry(e, true)).join('')}</ul>`);
    if (left.length) out.push(`<p class="left">${esc(p.leftTitle)}</p><ul class="findings">${left.map((e) => entry(e, false)).join('')}</ul>`);
    out.push(`<p class="summary">${esc(p.removeAfter)}</p>`);
  }
  out.push('</article>');

  out.push(`<article class="card"><div class="card-head"><h3>${esc(p.againTitle)}</h3></div><p>${esc(p.again)}</p><p class="summary">${esc(p.guard)}</p></article>`);
  return out.join('\n');
}

function incidentCard(r, env, t) {
  const out = [`<article class="card ${esc(r.status)}">`];
  out.push(
    `<div class="card-head"><h3>${esc(r.title)}</h3><span class="when">${r.disclosed ? `${esc(t.reported)} ${esc(r.disclosed)}` : esc(t.standing)}</span>` +
      `<span class="pill ${esc(r.status)}">${icon(STATUS_ICON[r.status] ?? 'info', 14)}${esc(t.status[r.status] ?? r.status)}</span></div>`,
  );
  out.push(`<p class="headline">${esc(env.displayText(r.headline))}</p>`);
  if (r.summary) out.push(`<p class="summary">${esc(r.summary)}</p>`);

  if (r.status !== 'clear' && r.findings.length) {
    const order = { critical: 0, warning: 1, note: 2 };
    const findings = [...r.findings].sort((a, b) => order[a.level] - order[b.level]);
    out.push(`<h4>${esc(t.findings)}</h4><ul class="findings">`);
    for (const f of findings) {
      out.push(`<li class="${esc(f.level)}"><div class="what">${esc(env.displayText(f.title))}</div>`);
      if (f.detail) out.push(`<div class="detail">${esc(env.displayText(f.detail))}</div>`);
      for (const e of f.evidence ?? []) out.push(`<code>${esc(env.displayText(e))}</code>`);
      if (f.more) out.push(`<div class="detail">${esc(t.more(f.more))}</div>`);
      if (f.git && f.git.remotes && f.git.remotes.length && f.level === 'critical') out.push(`<div class="detail">${esc(t.remote)}: ${esc(f.git.remotes.join(', '))}</div>`);
      out.push('</li>');
    }
    out.push('</ul>');
  }
  if (r.status !== 'clear' && r.remediation.length) {
    out.push(`<h4>${esc(t.whatToDo)}</h4><ol class="steps">${r.remediation.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>`);
  }

  const body = [];
  if (r.coverage.length) body.push(`<p><b>${esc(t.checked)}:</b> ${esc(r.coverage.join('; '))}.</p>`);
  for (const n of r.notes ?? []) body.push(`<p><b>${esc(t.note)}:</b> ${esc(env.displayText(n))}</p>`);
  for (const l of r.limits) body.push(`<p><b>${esc(t.notCovered)}:</b> ${esc(l)}</p>`);
  if (body.length) out.push(`<details${r.status === 'note' ? ' open' : ''}><summary>${esc(t.coverage)}</summary><div class="body">${body.join('')}</div></details>`);

  const links = (r.sources ?? []).filter((s) => /^https:\/\//.test(s.url ?? ''));
  if (links.length) {
    out.push(`<p class="sources">${esc(t.sources)}: ${links.map((s) => `<a href="${esc(s.url)}" rel="noopener noreferrer">${esc(s.title || s.url)}</a>`).join(' · ')}</p>`);
  }
  out.push('</article>');
  return out.join('\n');
}

const samePath = (a, b) => String(a).toLowerCase().replace(/[\\/]+$/, '') === String(b).toLowerCase().replace(/[\\/]+$/, '');

function inventoryGroup(title, items, env, t) {
  const out = [`<div class="group"><details><summary>${esc(title)}<span class="count">${esc(t.items(items.length))}</span></summary>`];
  if (items.length === 0) out.push(`<p class="lead">${esc(t.nothing)}</p>`);
  for (const kind of KIND_ORDER) {
    const group = items.filter((i) => i.kind === kind);
    if (group.length === 0) continue;
    out.push(`<div class="kind">${esc(t.kinds[kind] ?? KINDS[kind])} (${group.length})</div><ul class="items">`);
    for (const item of group) {
      const d = describeItem(item, env);
      const flags = item.flags.filter((f) => FLAGS[f] && f !== 'runs-code' && f !== 'from-repo').map((f) => t.flags[f] ?? FLAGS[f]);
      const tags = [...d.tags.map((x) => esc(x)), ...flags.map((x) => `<span class="flag">${esc(x)}</span>`)];
      out.push(
        `<li><div class="item-name">${esc(d.name)}${d.extra ? ` <code class="item-extra">${esc(d.extra)}</code>` : ''}</div>` +
          `${tags.length ? `<div class="item-tags">${tags.join(' · ')}</div>` : ''}</li>`,
      );
    }
    out.push('</ul>');
  }
  out.push('</details></div>');
  return out.join('\n');
}

/**
 * @param {{env:object, inventory:object, version:string}} ctx
 * @param {object[]} results  from runChecks()
 * @param {{lang?:string, now?:Date, reach?:object, plan?:object}} [opts]  `reach` is the result of scanReach(), when it was run;
 *        `plan` is the result of buildRecovery(), shown when a known incident was found
 * @returns {string} a complete HTML document
 */
export function renderHtml(ctx, results, opts = {}) {
  // Names read from files end up in this page. Whatever in them cannot be seen (control
  // characters, the ones that reverse the direction of text) is shown as a mark.
  return printablePage(page(ctx, results, opts));
}

function page(ctx, results, opts) {
  const { env, inventory: inv, version } = ctx;
  const lang = LANGUAGES.includes(opts.lang) ? opts.lang : 'en';
  const t = TEXT[lang];
  const when = minute(opts.now ?? new Date());
  const o = overall(results);

  const bannerTitle = o.status === 'clear' && o.n === 0 ? t.bannerClearSetup(o.setup) : { hit: t.bannerHit, exposed: t.bannerExposed, unknown: t.bannerUnknown, clear: t.bannerClear }[o.status](o.n);
  const reach = opts.reach ?? null;
  const plan = opts.plan && opts.plan.state !== 'none' ? opts.plan : null;
  const agents = inv.agents.map((a) => `${a.name} (${a.found ? t.found : t.notFound})`).join(', ');
  const all = inv.items;
  const { total: runs, floating } = countRunners(inv);
  const folders = inv.projects.filter((p) => p.exists).length;
  const tiles = [
    [all.length, ''],
    [runs, runs ? 'warn' : ''],
    [floating, floating ? 'warn' : ''],
    [folders, ''],
  ];

  const sorted = [...results].sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || newestFirst(a, b));

  const names = { 'claude-code': 'Claude Code', cursor: 'Cursor', codex: 'Codex', 'gemini-cli': 'Gemini CLI', 'claude-desktop': 'Claude Desktop', openclaw: 'OpenClaw', shared: lang === 'es' ? 'Compartido entre agentes' : 'Shared between agents' };
  for (const e of inv.editors ?? []) names[e.id] ??= e.name;
  const machine = all.filter((i) => !i.project || i.kind === 'plugin');
  const orderOf = (a) => ['claude-code', 'cursor', 'codex', 'gemini-cli', 'claude-desktop', 'openclaw', 'shared'].indexOf(a) + 1 || 99;
  const agentsSeen = [...new Set(machine.map((i) => i.agent))].sort((a, b) => orderOf(a) - orderOf(b) || a.localeCompare(b));
  const groups = agentsSeen.map((a) => inventoryGroup(t.onThisMachine(names[a] ?? a), machine.filter((i) => i.agent === a), env, t));
  for (const p of inv.projects) {
    if (!p.exists) continue;
    const items = all.filter((i) => i.project && i.kind !== 'plugin' && samePath(i.project, p.root));
    if (items.length === 0 && inv.projects.length > 1) continue;
    groups.push(inventoryGroup(t.project(env.display(p.root)), items, env, t));
  }

  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
${REPORT_MARK} ${esc(version)}">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${esc(t.title)} · ${esc(when)}</title>
<style>${CSS}</style>
</head>
<body>
<div class="page">
<header class="top">
<div class="brand">${icon('shield', 26)}wasihit</div>
<p class="tagline">${esc(t.tagline)}</p>
<nav><a href="#result">${esc(t.nav[0])}</a><a href="#incidents">${esc(t.nav[1])}</a>${plan ? `<a href="#plan">${esc((PLAN[lang] ?? PLAN.en).nav)}</a>` : ''}${reach ? `<a href="#reach">${esc(t.nav[2])}</a>` : ''}<a href="#inventory">${esc(t.nav[3])}</a></nav>
</header>
<ul class="promises">${t.promises.map((p) => `<li>${icon('check', 14)}${esc(p)}</li>`).join('')}</ul>

<section id="result" class="banner is-${o.status}">
<div class="disc">${icon(STATUS_ICON[o.status], 30)}</div>
<div><h1>${esc(bannerTitle)}</h1>
<p>${esc(t.bannerSub(when, agents))}${o.status === 'clear' && o.n && o.setup ? ` · ${esc(t.bannerSetup(o.setup))}` : ''}${o.status === 'clear' && o.notes ? ` · ${esc(t.bannerNotes(o.notes))}` : ''}</p></div>
</section>

<div class="tiles">
${tiles.map(([n, cls], i) => `<div class="tile${cls ? ` ${cls}` : ''}"><b>${n}</b><span>${esc(t.tiles[i])}</span></div>`).join('\n')}
</div>

<h2 id="incidents">${esc(t.incidents)}</h2>
${sorted.map((r) => incidentCard(r, env, t)).join('\n')}
<p class="lead">${esc(t.clearMeans)}</p>

${plan ? planSection(plan, env, lang) : ''}

${reach ? reachSection(reach, env, t) : ''}

<h2 id="inventory">${esc(t.inventory)}</h2>
<p class="lead">${esc(t.inventoryLead)}</p>
${groups.join('\n')}

<footer>
${inv.issues.length ? `<p>${esc(t.unreadable(inv.issues.length))}</p>` : ''}
${t.englishNote ? `<p>${esc(t.englishNote)}</p>` : ''}
<p>${esc(t.footer(version, when))}</p>
</footer>
</div>
</body>
</html>
`;
}
