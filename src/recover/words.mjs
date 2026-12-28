// The sentences of the recovery plan that are not about one service: how to remove an
// extension, a skill or an MCP server, and the frame around the lists. They are kept in
// English and Spanish because the page written by --report comes in both. What the feed
// says about an incident and how each kind of key is replaced are in English only, like
// the rest of the tool's catalogue.

const STEPS = {
  en: {
    'ext-folder': (s) => `Close ${s.editor}. Delete the extension's folder, so that nothing in it can run again:`,
    'ext-folder-manual': (s) =>
      `Close ${s.editor} and delete this folder in your file manager. No command is given, because the folder's name or place is not one that is safe to paste into a terminal.`,
    'ext-link': (s) => `Close ${s.editor}. This folder is a link: the extension's files are in ${s.target}. Delete that folder, and then the link, in your file manager.`,
    'ext-unlist': (s) => `Then take it off ${s.editor}'s list of installed extensions. If the command is not found, uninstall it in the Extensions panel instead:`,
    'ext-unlist-manual': (s) => `If ${s.editor} still lists it afterwards, uninstall it in the Extensions panel. With the folder gone, nothing of it can run.`,
    'ext-listed-only': (s) =>
      `Its folder is already gone, so nothing of it can run. ${s.editor}'s list of installed extensions still names it, and wasihit will keep reporting that. To clear the entry (if the command is not found, uninstall it in the Extensions panel):`,
    'ext-listed-only-manual': (s) =>
      `Its folder is already gone, so nothing of it can run. ${s.editor}'s list of installed extensions still names it, and wasihit will keep reporting that until you uninstall it in the Extensions panel.`,
    'ext-removal-note': (s) => `Nothing to delete: its folder is already gone. What was found is ${s.editor}'s own note that it removed this build.`,
    'skill-folder': () => "Delete the skill's folder:",
    'folder-manual': () => 'Delete this folder in your file manager. No command is given, because its name or place is not one that is safe to paste into a terminal.',
    'skill-synced': () => 'This skill is synced from your claude.ai account. Remove it there first, in the settings where your skills are listed, or the folder comes back.',
    'skill-project': (s) => `It comes with the project ${s.project}. If that project is in git, commit the removal: otherwise the skill returns with the next checkout and stays in everyone else's copy.`,
    'skill-plugin': (s) => `This skill is part of the plugin "${s.plugin}". Remove the plugin (in Claude Code: /plugin), not only this folder: the plugin would stay installed.`,
    'skill-link': (s) => `This folder is a link: the skill's files are in ${s.target}. Delete that folder, and then the link, in your file manager.`,
    'mcp-entry': (s) =>
      `Open ${s.file} in a plain text editor, not in the agent or its editor: starting those starts the server. Delete the entry "${s.name}"${s.section ? ` (under ${s.section})` : ''} and save.`,
    'mcp-project': () => 'The file belongs to a project. If it is in git, commit the removal, so that the server is not started on anyone else\'s machine.',
    'mcp-plugin': (s) => `This server comes with the plugin "${s.plugin}". Remove that plugin, and the server goes with it.`,
    'see-steps': () => 'No general way to remove this one: what to do with it depends on the incident, and its steps say.',
  },
  es: {
    'ext-folder': (s) => `Cierra ${s.editor}. Borra la carpeta de la extensión, para que nada de lo que contiene pueda volver a ejecutarse:`,
    'ext-folder-manual': (s) =>
      `Cierra ${s.editor} y borra esta carpeta desde el explorador de archivos. No se da un comando porque el nombre o la ubicación de la carpeta no es seguro para pegar en una terminal.`,
    'ext-link': (s) => `Cierra ${s.editor}. Esta carpeta es un enlace: los archivos de la extensión están en ${s.target}. Borra esa carpeta, y después el enlace, desde el explorador de archivos.`,
    'ext-unlist': (s) => `Después quítala de la lista de extensiones instaladas de ${s.editor}. Si el comando no existe, desinstálala desde el panel de Extensiones:`,
    'ext-unlist-manual': (s) => `Si ${s.editor} todavía la muestra después, desinstálala desde el panel de Extensiones. Sin la carpeta, nada de ella puede ejecutarse.`,
    'ext-listed-only': (s) =>
      `Su carpeta ya no está, así que nada de ella puede ejecutarse. La lista de extensiones instaladas de ${s.editor} todavía la nombra, y wasihit lo seguirá informando. Para quitar esa entrada (si el comando no existe, desinstálala desde el panel de Extensiones):`,
    'ext-listed-only-manual': (s) =>
      `Su carpeta ya no está, así que nada de ella puede ejecutarse. La lista de extensiones instaladas de ${s.editor} todavía la nombra, y wasihit lo seguirá informando hasta que la desinstales desde el panel de Extensiones.`,
    'ext-removal-note': (s) => `No hay nada que borrar: su carpeta ya no está. Lo que se encontró es la nota del propio ${s.editor} de que eliminó esta versión.`,
    'skill-folder': () => 'Borra la carpeta de la skill:',
    'folder-manual': () => 'Borra esta carpeta desde el explorador de archivos. No se da un comando porque su nombre o ubicación no es seguro para pegar en una terminal.',
    'skill-synced': () => 'Esta skill se sincroniza desde tu cuenta de claude.ai. Quítala primero allí, en los ajustes donde aparecen tus skills, o la carpeta volverá.',
    'skill-project': (s) => `Viene con el proyecto ${s.project}. Si ese proyecto está en git, guarda el borrado en un commit: si no, la skill vuelve con la próxima descarga y sigue en la copia de los demás.`,
    'skill-plugin': (s) => `Esta skill es parte del plugin «${s.plugin}». Quita el plugin (en Claude Code: /plugin) y no solo esta carpeta: el plugin seguiría instalado.`,
    'skill-link': (s) => `Esta carpeta es un enlace: los archivos de la skill están en ${s.target}. Borra esa carpeta, y después el enlace, desde el explorador de archivos.`,
    'mcp-entry': (s) =>
      `Abre ${s.file} en un editor de texto simple, no en el agente ni en su editor: al iniciarlos se inicia el servidor. Borra la entrada «${s.name}»${s.section ? ` (dentro de ${s.section})` : ''} y guarda.`,
    'mcp-project': () => 'El archivo pertenece a un proyecto. Si está en git, guarda el borrado en un commit, para que el servidor no se inicie en el equipo de nadie más.',
    'mcp-plugin': (s) => `Este servidor viene con el plugin «${s.plugin}». Quita ese plugin y el servidor se va con él.`,
    'see-steps': () => 'No hay una forma general de quitar esto: qué hacer depende del incidente, y sus pasos lo dicen.',
  },
};

/** One step of a removal, in words. `step.command`, when there is one, is printed after it. */
export function sayStep(step, lang = 'en') {
  const say = (STEPS[lang] ?? STEPS.en)[step.say] ?? STEPS.en[step.say];
  return say ? say(step) : '';
}

/** Every kind of step there is, for the tests. */
export const STEP_KINDS = Object.keys(STEPS.en);

const n1 = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** The frame of the plan. */
export const PLAN = {
  en: {
    title: 'Recovery plan',
    nav: 'Plan',
    lead: 'wasihit does not clean a machine, and it has changed nothing on this one. This is the order to work in, made for this machine. Start at the top.',
    leadReport: 'wasihit does not clean a machine, and it has changed nothing on this one. This is the order to work in, made for this machine: first the steps of each incident above, then the lists below.',
    nothing: 'Nothing from a known incident was found, so there is nothing to recover from.',
    nothingButSetup: 'Nothing from a known incident was found. What was found is in your own setup, and its steps are below.',
    otherCase:
      'The list of keys below is for one case only: you know from somewhere else that this machine was compromised (an incident this check does not know yet, a warning from your company, a program you should not have run). Then these are the keys and logins to change, most urgent first.',
    stepsTitle: (n) => (n === 1 ? 'Follow the steps of the incident' : 'Follow the steps of each incident'),
    stepsLead: 'They come from the people who took the attack apart, and they say whether this machine can be trusted again.',
    setupTitle: 'Fix what was found in your own setup',
    keysTitle: 'Change these keys and logins',
    keysTitleQuiet: 'The keys and logins on this machine',
    keysCount: (k) => `${k.found} found here; ${n1(k.usable, 'can be used as it is', 'can be used as they are')}`,
    keysLead:
      'Where the steps of an incident tell you to change keys or passwords, these are the ones found on this machine. A program that ran under your account could read each of them, and which were taken cannot be told from here, so the list is complete, most urgent first. Cancel the old ones from a device you trust, and sign in again on this machine only once it is clean: on a machine that is still being watched, a new key is handed over as it is made.',
    keysNone: (n) => `Nothing was found in the ${n} places where developer tools usually keep credentials.`,
    keysSkipped: 'The places where credentials are kept were not examined, so the list of keys to change is missing.',
    protectedTag: 'protected',
    removeTitle: 'Remove what was found',
    removeLead: (shell) =>
      `The commands are written for ${shell}. Use a window opened by the same user account that ran wasihit, because some start from that account's home folder. wasihit runs none of them: copy the ones you decide to use.`,
    removeNone: 'Nothing that was found has a place on disk to remove.',
    leftTitle: 'Left to the steps of the incident. Some of these are only at risk and may need an update, not removal; others are files the attack left behind, and what to do with those depends on the attack.',
    removeAfter: 'Removing these does not make a machine clean by itself. Where the steps of the incident say to reinstall the system, that is the sure way.',
    findings: (n) => n1(n, 'finding', 'findings'),
    againTitle: 'Check again',
    again: 'Run "wasihit" again when you are done. It reports what is on the machine at that moment, so a clear result then means the things above are gone, not that nothing was taken while they were here.',
    guard: 'To have Claude Code ask before it reads a key or installs from a known attack: wasihit guard',
    couldNotFinish: (n) => `${n1(n, 'check', 'checks')} could not finish, so this plan may be missing something. Run "wasihit" to see which.`,
    tiers: null,
  },
  es: {
    title: 'Plan de recuperación',
    nav: 'Plan',
    lead: 'wasihit no limpia un equipo, y no cambió nada en este. Este es el orden en que conviene trabajar, hecho para este equipo. Empieza por arriba.',
    leadReport: 'wasihit no limpia un equipo, y no cambió nada en este. Este es el orden en que conviene trabajar, hecho para este equipo: primero los pasos de cada incidente de arriba, después las listas de abajo.',
    nothing: 'No se encontró nada de un incidente conocido, así que no hay nada de qué recuperarse.',
    nothingButSetup: 'No se encontró nada de un incidente conocido. Lo que se encontró está en tu propia configuración, y sus pasos están abajo.',
    otherCase:
      'La lista de llaves de abajo es para un solo caso: sabes por otro lado que este equipo fue comprometido (un incidente que esta revisión todavía no conoce, un aviso de tu empresa, un programa que no debiste ejecutar). En ese caso, estas son las llaves y los accesos que hay que cambiar, lo más urgente primero.',
    stepsTitle: (n) => (n === 1 ? 'Sigue los pasos del incidente' : 'Sigue los pasos de cada incidente'),
    stepsLead: 'Vienen de quienes analizaron el ataque, y dicen si se puede volver a confiar en este equipo.',
    setupTitle: 'Corrige lo que se encontró en tu propia configuración',
    keysTitle: 'Cambia estas llaves y accesos',
    keysTitleQuiet: 'Las llaves y accesos de este equipo',
    keysCount: (k) => `${n1(k.found, 'encontrada', 'encontradas')} aquí; ${n1(k.usable, 'se puede usar tal como está', 'se pueden usar tal como están')}`,
    keysLead:
      'Donde los pasos de un incidente dicen cambiar llaves o contraseñas, estas son las que se encontraron en este equipo. Un programa que se ejecutó con tu cuenta pudo leer cada una, y desde aquí no se puede saber cuáles se llevaron, así que la lista está completa, lo más urgente primero. Cancela las viejas desde un dispositivo en el que confíes, y vuelve a iniciar sesión en este equipo solo cuando esté limpio: en un equipo que todavía está siendo observado, una llave nueva se entrega en el momento en que se crea.',
    keysNone: (n) => `No se encontró nada en los ${n} lugares donde las herramientas de desarrollo suelen guardar credenciales.`,
    keysSkipped: 'No se revisaron los lugares donde se guardan las credenciales, así que falta la lista de llaves que hay que cambiar.',
    protectedTag: 'protegido',
    removeTitle: 'Quita lo que se encontró',
    removeLead: (shell) =>
      `Los comandos están escritos para ${shell === 'PowerShell' ? 'PowerShell' : 'una terminal (sh, bash o zsh)'}. Usa una ventana abierta con la misma cuenta de usuario que ejecutó wasihit, porque algunos parten de la carpeta personal de esa cuenta. wasihit no ejecuta ninguno: copia los que decidas usar.`,
    removeNone: 'Nada de lo que se encontró tiene un lugar en el disco que quitar.',
    leftTitle: 'Queda para los pasos del incidente. Algunas de estas cosas solo están en riesgo y pueden necesitar una actualización, no un borrado; otras son archivos que dejó el ataque, y qué hacer con ellos depende del ataque.',
    removeAfter: 'Quitar esto no deja un equipo limpio por sí solo. Donde los pasos del incidente dicen reinstalar el sistema, esa es la forma segura.',
    findings: (n) => n1(n, 'hallazgo', 'hallazgos'),
    againTitle: 'Revisa de nuevo',
    again: 'Ejecuta «wasihit» otra vez cuando termines. Informa lo que hay en el equipo en ese momento: un resultado limpio significa entonces que lo de arriba ya no está, no que no se llevaron nada mientras estuvo.',
    guard: 'Para que Claude Code pregunte antes de leer una llave o de instalar algo de un ataque conocido: wasihit guard',
    couldNotFinish: (n) => `${n1(n, 'comprobación no pudo', 'comprobaciones no pudieron')} terminar, así que a este plan puede faltarle algo. Ejecuta «wasihit» para ver cuál.`,
    tiers: {
      funds: ['Primero los fondos', 'Una transferencia desde una billetera no se puede deshacer.'],
      identity: ['Después, lo que permite subir código o publicar paquetes en tu nombre', 'Llega a otras personas: con un token robado se publica una actualización maliciosa con tu nombre.'],
      browser: ['Después, las cuentas en las que tienes sesión abierta en un navegador', 'Una sesión copiada funciona sin la contraseña y sin el segundo paso, y tu correo sirve para cambiar todas las demás contraseñas.'],
      cloud: ['Después, las cuentas de nube y hosting', 'Guardan datos, y lo que se ejecuta en ellas se te cobra a ti.'],
      ai: ['Después, las cuentas de IA', 'Se te cobran a ti, y algunas guardan tus conversaciones y archivos.'],
      rest: ['Después, las bases de datos y las llaves escritas en texto plano', 'Cada una pertenece a un servicio distinto: revísalas una por una.'],
    },
  },
};
