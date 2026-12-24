// Interface texts. Environments bring their own, already in both languages.
const texts = {
  frontTitle: { es: 'Nadie les ha enseñado a volar', en: 'Nobody taught them to fly' },
  ride: { es: 'Súbete a un dron', en: 'Ride a drone' },
  getOff: { es: 'Bájate del dron', en: 'Get off the drone' },
  fly: { es: 'Échalos a volar', en: 'Let them fly' },
  toLab: { es: 'Abrir el laboratorio', en: 'Open the laboratory' },
  toFront: { es: 'Portada', en: 'Front page' },
  whenReal: { es: 'Generación {g}, a velocidad real', en: 'Generation {g}, at real speed' },
  whenLapse: { es: 'Generación {g}, a cámara rápida', en: 'Generation {g}, in time-lapse' },
  whenAboard: { es: 'Generación {g}, a bordo del dron {i}', en: 'Generation {g}, aboard drone {i}' },
  whenPaused: { es: 'Generación {g}, en pausa', en: 'Generation {g}, paused' },
  whatFirst: {
    es: 'Son {n} drones, cada uno con una IA diminuta hecha al azar. Se estrellan.',
    en: '{n} drones, each with a tiny AI made at random. They crash.',
  },
  whatLoaded: {
    es: 'Son {n} drones y todos descienden de la IA que has cargado.',
    en: '{n} drones, and they all descend from the AI you loaded.',
  },
  whatLapse: {
    es: 'Los mejores tienen crías casi iguales a ellos. El resto desaparece.',
    en: 'The best ones have offspring almost like them. The rest disappear.',
  },
  whatStart: { es: 'Salen {n} drones, crías de los mejores de la anterior.', en: '{n} drones set off, offspring of the best ones before them.' },
  whatNow: { es: '{c} de {n} ya han cruzado un aro y siguen volando.', en: '{c} of {n} have flown through a ring and are still flying.' },
  whatNowOne: { es: 'Uno de {n} ya ha cruzado un aro y sigue volando.', en: 'One of {n} has flown through a ring and is still flying.' },
  whatThen: { es: 'En la generación 0 eran {c}.', en: 'In generation 0 it was {c}.' },
  aboardNone: { es: 'Todavía no ha cruzado ningún aro.', en: 'It has not flown through any ring yet.' },
  aboardAgain: { es: 'Circuito nuevo: empieza otra vez de cero.', en: 'A new circuit: it starts again from zero.' },
  aboardOne: { es: 'Ya ha cruzado un aro.', en: 'It has flown through one ring.' },
  aboardMany: { es: 'Lleva {r} aros seguidos.', en: 'It has flown through {r} rings in a row.' },
  aboardLost: { es: 'El otro se ha estrellado y has saltado a este.', en: 'The other one crashed and you jumped to this one.' },
  aboardCrashed: { es: 'Se ha estrellado y vuelve a salir.', en: 'It crashed and has set off again.' },
  stripKey: {
    es: 'No es un vídeo: se entrenan ahora mismo en tu gráfica. Cada raya es una generación, y más alta es más aros seguidos.',
    en: 'This is not a video: they are training right now on your graphics card. Each mark is a generation, and taller means more rings in a row.',
  },
  aboardKey: { es: 'El aro verde es el siguiente. Las chispas rojas son choques.', en: 'The green ring is the next one. The red sparks are crashes.' },
  strip: { es: 'Aros seguidos de cada generación. Todavía no ha terminado ninguna.', en: 'Rings in a row of each generation. None has finished yet.' },
  stripLive: {
    es: 'Aros seguidos de cada generación, de media por intento: {first} en la primera y {now} en la última, tras {g} generaciones.',
    en: 'Rings in a row of each generation, on average per attempt: {first} in the first one and {now} in the last one, after {g} generations.',
  },

  raceGo: { es: 'Echar una carrera', en: 'Race it' },
  raceNeeds: { es: 'Tu dron compite cuando acabe {need} de {all} circuitos.', en: 'Your drone can race once it completes {need} of {all} circuits.' },
  raceSoFar: { es: 'Ya acaba {laps}.', en: 'So far: {laps}.' },
  raceReady: { es: 'Ya acaba {laps} de {all} circuitos.', en: 'It now completes {laps} of {all} circuits.' },
  raceHouse: { es: 'Rival: el dron de la casa, {g} generaciones.', en: 'Rival: the house drone, {g} generations.' },
  raceWaits: { es: '{name} te espera.', en: '{name} is waiting for you.' },
  raceWaitsNobody: { es: 'Tu rival te espera.', en: 'Your rival is waiting for you.' },
  raceDamaged: { es: 'Este enlace de carrera está incompleto o roto. Pide que te lo manden otra vez. Mientras, puedes entrenar el tuyo.', en: 'This race link is incomplete or broken. Ask for it again. Meanwhile, you can train your own drone.' },
  raceVersion: { es: 'Este enlace de carrera es de otra versión de la página. Recárgala, o pide uno nuevo.', en: 'This race link is from another version of the page. Reload it, or ask for a new one.' },
  raceMismatch: { es: 'Este enlace no es de una carrera de drones, así que aquí no se puede abrir.', en: 'This link is not a drone race, so it cannot be opened here.' },
  raceMine: { es: 'Tu dron', en: 'Your drone' },
  raceHouseName: { es: 'La casa', en: 'The house' },
  raceNobody: { es: 'Tu rival', en: 'Your rival' },
  raceRings: { es: '{r} de {all} aros', en: '{r} of {all} rings' },
  raceOut: { es: 'Fuera, con {r}', en: 'Out, with {r}' },
  raceAhead: { es: '{name} va por delante.', en: '{name} is ahead.' },
  raceCrash: { es: '{name} se ha estrellado.', en: '{name} has crashed.' },
  raceLeave: { es: 'Salir', en: 'Leave' },
  raceWon: { es: 'Gana tu dron', en: 'Your drone wins' },
  raceHouseWon: { es: 'Gana la casa', en: 'The house wins' },
  raceRivalWon: { es: 'Gana {name}', en: '{name} wins' },
  raceNobodyWon: { es: 'Gana tu rival', en: 'Your rival wins' },
  raceTie: { es: 'Empate', en: 'A tie' },
  raceFaster: { es: 'Por {gap} s: {a} contra {b}.', en: 'By {gap} s: {a} against {b}.' },
  raceOnlyCrash: { es: 'Acaba la vuelta en {a} s. El otro se ha estrellado. Aros que llevaba: {q}.', en: 'It completes the lap in {a} s. The other one crashed. Rings it had: {q}.' },
  raceOnlyLimit: { es: 'Acaba la vuelta en {a} s. El otro no la acaba en {limit} s.', en: 'It completes the lap in {a} s. The other one does not in {limit} s.' },
  raceStanding: { es: 'Sigue en el aire a los {limit} s, aunque sin acabar la vuelta. El otro se ha estrellado.', en: 'Still flying after {limit} s, although the lap is not complete. The other one crashed.' },
  raceFurtherCrash: { es: 'Se han estrellado los dos, y este llegó más lejos. Aros: {r} a {q}.', en: 'Both crashed, and this one got further. Rings: {r} to {q}.' },
  raceFurtherLimit: { es: 'Ninguno acaba en {limit} s, y este llegó más lejos. Aros: {r} a {q}.', en: 'Neither finishes in {limit} s, and this one got further. Rings: {r} to {q}.' },
  raceTieTime: { es: 'Los dos acaban la vuelta en {a} s.', en: 'Both complete the lap in {a} s.' },
  raceTieCrash: { es: 'Se han estrellado los dos con los mismos aros: {r}.', en: 'Both crashed with the same rings: {r}.' },
  raceTieLimit: { es: 'Ninguno acaba en {limit} s y llevan los mismos aros: {r}.', en: 'Neither finishes in {limit} s and they have the same rings: {r}.' },
  raceAgain: { es: 'Otra vez', en: 'Again' },
  raceOther: { es: 'Otro circuito', en: 'Another circuit' },
  raceInvite: { es: 'Reta a un amigo', en: 'Challenge a friend' },
  raceTrainMore: { es: 'Seguir entrenando', en: 'Keep training' },
  raceName: { es: 'Tu nombre, si quieres', en: 'Your name, if you like' },
  raceShare: { es: 'Compartir', en: 'Share' },
  raceShareText: { es: 'He entrenado un dron. ¿El tuyo es más rápido?', en: 'I trained a drone. Is yours faster?' },
  raceMayDiffer: { es: 'Lleva tu dron y este circuito. En otra gráfica los tiempos pueden cambiar un poco.', en: 'It carries your drone and this circuit. On another graphics card the times may change a little.' },
  raceChallenge: { es: '{name} te reta', en: '{name} challenges you' },
  raceChallengeNobody: { es: 'Te retan a una carrera', en: 'You have been challenged' },
  raceItsDrone: { es: 'Este es su dron, en el circuito de la carrera.', en: 'This is their drone, on the circuit of the race.' },
  raceItDoes: { es: 'Lo acaba en {s} s.', en: 'It completes it in {s} s.' },
  raceItCrashes: { es: 'Se estrella. Aros que cruza antes: {r}.', en: 'It crashes. Rings crossed before that: {r}.' },
  raceItIsLost: { es: 'No llega a acabarlo. Aros que cruza: {r}.', en: 'It does not complete it. Rings crossed: {r}.' },
  raceTrainYours: { es: 'Entrena el tuyo', en: 'Train yours' },

  challenge: { es: 'Elige un reto', en: 'Pick a challenge' },
  switchLanguage: { es: 'English', en: 'Español' },
  world: { es: 'El mundo', en: 'The world' },
  canvas: {
    es: 'Mundo en directo. Con el teclado: Intro elige o pinta en el centro, espacio pausa, flechas y + − mueven la vista.',
    en: 'Live world. Keyboard: Enter picks or paints at the centre, space pauses, arrows and + − move the view.',
  },
  canvasFit: {
    es: 'Mundo en directo. Con el teclado: las flechas cambian de IA, espacio pausa.',
    en: 'Live world. Keyboard: arrows change to another AI, space pauses.',
  },
  canvasSpace: {
    es: 'Mundo en directo, en 3D. Con el teclado: las flechas giran la vista, + − la acercan o alejan, Intro sigue a una IA o vuelve a la vista general, espacio pausa.',
    en: 'Live world, in 3D. Keyboard: arrows turn the view, + − bring it closer or further, Enter follows an AI or goes back to the whole view, space pauses.',
  },
  intro: {
    es: '{n} cerebros empiezan sin saber nada. Los mejores tienen crías casi iguales a ellos, y así generación tras generación.',
    en: '{n} brains start out knowing nothing. The best ones have offspring almost like them, generation after generation.',
  },
  introLoaded: {
    es: '{n} cerebros parten del que has cargado. Los mejores tienen crías casi iguales a ellos, y así generación tras generación.',
    en: '{n} brains start from the one you loaded. The best ones have offspring almost like them, generation after generation.',
  },
  tools: { es: 'Qué hace el puntero', en: 'What the pointer does' },
  look: { es: 'Mirar', en: 'Look' },
  zoom: { es: 'Zoom', en: 'Zoom' },
  zoomIn: { es: 'Acercar', en: 'Zoom in' },
  zoomOut: { es: 'Alejar', en: 'Zoom out' },
  progress: { es: 'Avance de la generación', en: 'Generation progress' },

  train: { es: 'Entrenar {n} generaciones', en: 'Train {n} generations' },
  stop: { es: 'Parar en la {n}', en: 'Stop at {n}' },
  play: { es: 'Seguir', en: 'Resume' },
  pause: { es: 'Pausar', en: 'Pause' },
  step: { es: 'Un paso', en: 'One step' },
  restart: { es: 'Empezar de cero', en: 'Start over' },
  speed: { es: 'Velocidad', en: 'Speed' },
  slow: { es: 'Lento', en: 'Slow' },
  normal: { es: 'Normal', en: 'Normal' },
  fast: { es: 'Rápido', en: 'Fast' },
  max: { es: 'A tope', en: 'Flat out' },
  record: { es: 'Grabar vídeo', en: 'Record video' },
  recording: { es: 'Parar y descargar ({s} s)', en: 'Stop and download ({s} s)' },
  noVideo: { es: 'Este navegador no puede grabar vídeo.', en: 'This browser cannot record video.' },

  loading: { es: 'Preparando el mundo…', en: 'Getting the world ready…' },
  statusStart: {
    es: 'Generación 0: actúan al azar. Pulsa «Entrenar» y mira la curva.',
    en: 'Generation 0: they act at random. Press “Train” and watch the curve.',
  },
  statusLoaded: {
    es: 'Generación 0: todos descienden del cerebro que has cargado.',
    en: 'Generation 0: everybody descends from the brain you loaded.',
  },
  statusLive: {
    es: 'Generación {g}: {now} {metric}, de media entre todos. En la primera, {first}.',
    en: 'Generation {g}: {now} {metric}, on average among all. In the first one, {first}.',
  },
  chart: { es: 'Curva de aprendizaje', en: 'Learning curve' },
  chartEmpty: { es: 'La curva empieza al acabar la primera generación', en: 'The curve starts when the first generation ends' },
  generation: { es: 'Generación {g}', en: 'Generation {g}' },
  first: { es: 'al empezar', en: 'at the start' },

  experiment: { es: 'El experimento', en: 'The experiment' },
  senses: { es: 'Qué percibe', en: 'What it senses' },
  actions: { es: 'Qué puede hacer', en: 'What it can do' },
  size: { es: 'Tamaño del cerebro', en: 'Brain size' },
  neurons: { es: '{n} neuronas', en: '{n} neurons' },
  rewards: { es: 'Qué se premia', en: 'What gets rewarded' },
  rewardsNote: { es: 'Muévelo cuando quieras: cuenta desde esta generación.', en: 'Move these any time: they count from this generation on.' },
  prize: { es: 'premio', en: 'prize' },
  penalty: { es: 'castigo', en: 'penalty' },
  ignored: { es: 'da igual', en: 'ignored' },
  pending: {
    es: 'Ese cambio necesita cerebros nuevos: se pierden las {n} generaciones entrenadas.',
    en: 'That change needs new brains: the {n} trained generations will be lost.',
  },
  pendingLoaded: {
    es: 'Ese cambio necesita cerebros nuevos: se pierde el que has cargado.',
    en: 'That change needs new brains: the one you loaded will be lost.',
  },
  apply: { es: 'Empezar de cero con el cambio', en: 'Start over with the change' },
  undo: { es: 'Dejarlo como estaba', en: 'Leave it as it was' },
  needOne: { es: 'Necesita al menos un sentido y una acción.', en: 'It needs at least one sense and one action.' },

  mindBest: { es: 'El cerebro de la mejor IA de la última generación', en: 'The brain of the last generation’s best' },
  mindLoaded: { es: 'El cerebro que has cargado', en: 'The brain you loaded' },
  mindFirst: { es: 'Un cerebro al azar', en: 'A random brain' },
  mindOther: { es: 'El cerebro de la IA nº {i}', en: 'The brain of AI no. {i}' },
  mindNote: { es: 'Lo que nota, piensa y hace ahora mismo. Toca otra IA en el mundo para ver el suyo.', en: 'What it notices, thinks and does right now. Tap another one in the world to see theirs.' },
  brain: { es: 'Red neuronal en directo: sentidos, neuronas y acciones', en: 'Live neural network: senses, neurons and actions' },
  plus: { es: 'valor positivo', en: 'positive value' },
  minus: { es: 'valor negativo', en: 'negative value' },

  exam: { es: 'El examen', en: 'The exam' },
  examNote: { es: 'La mejor IA, en mundos que nunca ha visto, contra cerebros al azar y contra la mejor de la primera generación. Luego se le tapa cada sentido.', en: 'The best AI, in worlds it has never seen, against random brains and against the best of the first generation. Then each sense is blocked in turn.' },
  examNoteLoaded: { es: 'La mejor IA, en mundos que nunca ha visto, contra cerebros al azar. Luego se le tapa cada sentido.', en: 'The best AI, in worlds it has never seen, against random brains. Then each sense is blocked in turn.' },
  test: { es: 'Probar mi IA', en: 'Test my AI' },
  testing: { es: 'Probando…', en: 'Testing…' },
  trainFirst: { es: 'Entrena una generación y podrás examinar a la mejor IA.', en: 'Train one generation and you can test the best AI.' },
  examOld: { es: 'Este resultado es de la generación {g}. Vuelve a probarla para ver cómo va ahora.', en: 'This result is from generation {g}. Test it again to see how it does now.' },
  examRewards: { es: 'Has cambiado los premios después de este resultado, y la mejor puede ser otra. Vuelve a probarla.', en: 'You changed the rewards after this result, and the best one may be another. Test it again.' },
  yours: { es: 'Tu IA', en: 'Your AI' },
  random: { es: 'Al azar', en: 'Random' },
  firstBest: { es: 'La mejor de la primera', en: 'Best of the first' },
  without: { es: 'Sin «{s}»', en: 'Without “{s}”' },
  measured: { es: 'Se mide en {metric}, premies lo que premies.', en: 'Measured in {metric}, whatever you reward.' },
  verdictWorse: {
    es: 'Tu IA lo hace peor que el azar: {a} {metric} frente a {b}. Mira qué estás premiando.',
    en: 'Your AI does worse than chance: {a} {metric} against {b}. Check what you are rewarding.',
  },
  verdictSame: {
    es: 'Tu IA todavía no supera al azar: {a} {metric} frente a {b}. Entrena más o cambia qué se premia.',
    en: 'Your AI does not beat chance yet: {a} {metric} against {b}. Train more or change what gets rewarded.',
  },
  verdictSlight: {
    es: 'Tu IA supera al azar, pero por poco: {a} {metric} frente a {b}. Entrena más.',
    en: 'Your AI beats chance, but only just: {a} {metric} against {b}. Train more.',
  },
  verdictBeats: {
    es: 'Tu IA supera al azar: {a} {metric} frente a {b}.',
    en: 'Your AI beats chance: {a} {metric} against {b}.',
  },
  verdictLearned: {
    es: 'Tu mejor IA ha aprendido: {a} {metric}. Al azar son {b}, y la mejor de la primera generación sacaba {f}.',
    en: 'Your best AI has learned: {a} {metric}. Chance gets {b}, and the best of the first generation got {f}.',
  },
  verdictChosen: {
    es: 'Tu IA supera al azar: {a} {metric} frente a {b}. Pero la mejor de la primera generación ya sacaba {f}: evolucionar ha añadido poco.',
    en: 'Your AI beats chance: {a} {metric} against {b}. But the best of the first generation already got {f}: evolving has added little.',
  },
  needs: { es: 'Lo que más usa es «{s}»: sin eso baja a {v}.', en: 'It relies most on “{s}”: without it, it drops to {v}.' },
  needsNone: { es: 'Ningún sentido le resulta imprescindible: quitarle uno apenas cambia nada.', en: 'No single sense is essential: blocking one barely changes anything.' },
  hinders: { es: '«{s}» le estorba: sin eso sube a {v}.', en: '“{s}” gets in its way: without it, it rises to {v}.' },

  keep: { es: 'Llévatela', en: 'Take it with you' },
  keepNote: { es: 'JSON para volver a cargarla aquí; ONNX para usarla en tus programas.', en: 'JSON to load it back here; ONNX to use it in your own programs.' },
  erase: { es: 'Se borrarán las {n} generaciones entrenadas de «{env}». ¿Seguir?', en: 'The {n} generations trained in “{env}” will be erased. Go on?' },
  eraseLoaded: { es: 'Se quitará el cerebro que has cargado en «{env}». ¿Seguir?', en: 'The brain you loaded in “{env}” will be removed. Go on?' },
  load: { es: 'Cargar un JSON', en: 'Load a JSON' },
  saved: { es: 'Descargado: {f}', en: 'Downloaded: {f}' },
  loaded: { es: 'Cargado. Todos parten de ese cerebro: pruébalo o sigue entrenando.', en: 'Loaded. Everybody starts from that brain: test it or keep training.' },
  fileBroken: { es: 'Ese archivo no es un cerebro de Darwin GPU, o está dañado.', en: 'That file is not a Darwin GPU brain, or it is damaged.' },
  fileUnread: { es: 'No se ha podido leer ese archivo. ¿Se ha movido o borrado? Vuelve a elegirlo.', en: 'That file could not be read. Was it moved or deleted? Choose it again.' },
  fileOther: { es: 'Ese cerebro es de un reto que aquí no existe.', en: 'That brain belongs to a challenge that does not exist here.' },
  fileMismatch: { es: 'Ese cerebro no encaja con el reto «{env}»: sus sentidos, acciones o tamaño no coinciden.', en: 'That brain does not fit “{env}”: its senses, actions or size do not match.' },

  noGpuTitle: { es: 'Tu navegador no puede usar la gráfica', en: 'Your browser cannot use the graphics card' },
  noGpu: {
    es: 'Darwin GPU entrena dentro de tu gráfica con WebGPU. Ábrelo en Chrome o Edge al día, en Safari 26 o en un ordenador. Si ya usas uno de ellos, activa la aceleración por hardware en los ajustes y reinicia el navegador.',
    en: 'Darwin GPU trains inside your graphics card using WebGPU. Open it in an up-to-date Chrome or Edge, in Safari 26, or on a computer. If you already use one of them, turn on hardware acceleration in its settings and restart it.',
  },
  about: {
    es: 'Miles de drones evolucionan en tu gráfica para cruzar un circuito de aros. Tú eliges qué percibe la IA y qué se le premia, la ves cambiar y te llevas la mejor.',
    en: 'Thousands of drones evolve on your graphics card to fly through a circuit of rings. You choose what the AI senses and what gets rewarded, watch it change and take the best one with you.',
  },
  aboutImage: { es: 'Drones cruzando aros en un mundo en 3D', en: 'Drones flying through rings in a 3D world' },
  copy: { es: 'Copiar el enlace', en: 'Copy the link' },
  copied: { es: 'Enlace copiado', en: 'Link copied' },
  failedTitle: { es: 'El laboratorio no ha podido arrancar', en: 'The laboratory could not start' },
  failed: {
    es: 'La gráfica ha dado un error. Cierra otras pestañas o programas que la estén usando y recarga la página. Lo entrenado aquí no se puede recuperar.',
    en: 'The graphics card returned an error. Close other tabs or programs that are using it and reload the page. What you trained here cannot be recovered.',
  },
  lostTitle: { es: 'Se ha perdido la conexión con la gráfica', en: 'The connection to the graphics card was lost' },
  lost: {
    es: 'Pasa si el ordenador se suspende, se actualiza el controlador o falta memoria. Lo entrenado en esta página no se puede recuperar; al recargar empiezas otra vez.',
    en: 'It happens when the computer sleeps, the driver updates or memory runs out. What you trained on this page cannot be recovered; reloading starts again.',
  },
  reload: { es: 'Recargar la página', en: 'Reload the page' },
};

export let language = navigator.language?.toLowerCase().startsWith('es') ? 'es' : 'en';
export const setLanguage = (l) => (language = l);

/** Text for `key`, with {placeholders} filled in. */
export const t = (key, values = {}) => texts[key][language].replace(/\{(\w+)\}/g, (_, name) => values[name]);

/** Picks the current language of an environment's {en, es} text. */
export const pick = (both) => both[language];

/** Numbers and metrics with the decimal mark of the language. */
export const local = (text) => (language === 'es' ? String(text).replace('.', ',') : String(text));
export const count = (n) => n.toLocaleString(language, { useGrouping: 'always' });

export function translatePage() {
  document.documentElement.lang = language;
  for (const e of document.querySelectorAll('[data-t]')) e.textContent = t(e.dataset.t);
  for (const e of document.querySelectorAll('[data-label]')) e.setAttribute('aria-label', t(e.dataset.label));
}
