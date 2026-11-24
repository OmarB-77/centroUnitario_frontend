// js/scanner.js
//
// Scanner barcode/QR LIVE dalla fotocamera (R15.1, R15.4-R15.7), basato su
// `html5-qrcode` 2.3.8. Segue la ricetta collaudata in
// .kiro/steering/scansione-barcode-camera.md.
//
// Contratto pubblico:
//   startScan(containerId, onSuccess, onError, formats = DEFAULT_FORMATS)
//   stopScan()
//
//   - onSuccess(testo): chiamata UNA sola volta alla prima lettura valida, dopo
//     aver fermato lo scanner (la fotocamera si spegne da sola).
//   - onError(codice): 'TIMEOUT' (nessun codice letto entro 30 s),
//     'CAMERA_ERROR' (la camera non parte) o 'LIBRARY_ERROR' (libreria non
//     caricabile, es. offline). In tutti i casi lo scanner è già fermo.
//
// Regole di robustezza:
//   - stato in variabili di modulo (activeScanner, activeTimeoutId);
//   - startScan ferma SEMPRE l'eventuale scansione precedente (evita due
//     istanze sullo stesso stream: causa tipica di "camera in uso");
//   - stopScan è sicuro da chiamare sempre, anche senza scansione attiva;
//   - la camera preferita (localStorage) è tentata per prima; se fallisce si
//     ripiega su { facingMode: "environment" } (i deviceId possono cambiare);
//   - senza preferenza si usa la camera POSTERIORE, non "la prima della lista".
//
// Solo scansione LIVE: nessun uso di scanFile né di input immagine (R15.4).
//
// NOTA sulla libreria: l'import è DINAMICO così il semplice caricamento di
// questo modulo (importato da tutte le schermate) non dipende dalla rete: se la
// CDN non è raggiungibile l'app si avvia comunque e lo scanner segnala
// 'LIBRARY_ERROR', lasciando l'inserimento manuale del codice.

/** Build ESM di html5-qrcode con VERSIONE PINNATA (non usare tag mobili). */
export const HTML5_QRCODE_ESM_URL =
  "https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/+esm";

/** Chiave di localStorage con l'id della fotocamera scelta in Impostazioni. */
export const CHIAVE_CAMERA_PREFERITA = "preferred_camera_id";

/** Secondi di scansione senza esito dopo i quali la camera viene spenta. */
export const TIMEOUT_SCANSIONE_MS = 30000;

/**
 * Valori numerici di Html5QrcodeSupportedFormats (verificati sul sorgente della
 * 2.3.8). NON usare valori a memoria: CODE_39 = 3 (1 è AZTEC).
 */
export const FORMATI = Object.freeze({
  QR_CODE: 0,
  CODE_39: 3,
  CODE_128: 5,
  ITF: 8,
  EAN_13: 9,
  EAN_8: 10,
  UPC_A: 14,
  UPC_E: 15,
});

/**
 * Formati decodificati di default: i codici a barre lineari più comuni nelle
 * etichette di magazzino più il QR. Meno formati = decodifica più veloce e meno
 * falsi positivi: restringere se le etichette usano un solo tipo.
 */
export const DEFAULT_FORMATS = Object.freeze([
  FORMATI.QR_CODE,
  FORMATI.CODE_39,
  FORMATI.CODE_128,
  FORMATI.ITF,
  FORMATI.EAN_13,
  FORMATI.EAN_8,
  FORMATI.UPC_A,
  FORMATI.UPC_E,
]);

/**
 * Errore con messaggio in italiano adatto alla UI (usato da enumeraCamere).
 * `codice`: 'no-libreria' | 'no-camera' | 'permesso-negato' | 'generico'.
 */
export class ScannerError extends Error {
  /**
   * @param {string} message messaggio in italiano
   * @param {string} [codice]
   */
  constructor(message, codice = "generico") {
    super(message);
    this.name = "ScannerError";
    this.codice = codice;
  }
}

// ---------------------------------------------------------------------------
// Preferenza fotocamera (localStorage)
// ---------------------------------------------------------------------------

/** localStorage con guardia per ambienti che non lo espongono (privacy mode). */
function storage() {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Id della fotocamera preferita salvata in Impostazioni.
 * @returns {string|null}
 */
export function cameraPreferita() {
  const s = storage();
  if (!s) return null;
  const v = s.getItem(CHIAVE_CAMERA_PREFERITA);
  return v && v !== "" ? v : null;
}

/**
 * Salva (o rimuove, con null/'') l'id della fotocamera preferita.
 * @param {string|null} id
 * @returns {boolean} false se lo storage non è disponibile
 */
export function salvaCameraPreferita(id) {
  const s = storage();
  if (!s) return false;
  if (typeof id === "string" && id !== "") {
    s.setItem(CHIAVE_CAMERA_PREFERITA, id);
  } else {
    s.removeItem(CHIAVE_CAMERA_PREFERITA);
  }
  return true;
}

// ---------------------------------------------------------------------------
// Caricamento libreria
// ---------------------------------------------------------------------------

let libreriaCache = null;

/**
 * Carica (una volta sola) la classe Html5Qrcode dalla CDN.
 * @returns {Promise<Function>} la classe Html5Qrcode
 * @throws se la libreria non è caricabile
 */
async function caricaLibreria() {
  if (libreriaCache) return libreriaCache;
  const mod = await import(/* @vite-ignore */ HTML5_QRCODE_ESM_URL);
  const Html5Qrcode = mod?.Html5Qrcode ?? mod?.default?.Html5Qrcode;
  if (typeof Html5Qrcode !== "function") {
    throw new Error("Html5Qrcode non esportata dal modulo");
  }
  libreriaCache = Html5Qrcode;
  return Html5Qrcode;
}

/**
 * Classifica un errore di accesso alla fotocamera.
 * @param {unknown} err
 * @returns {"permesso-negato"|"no-camera"}
 */
function classificaErroreCamera(err) {
  const nome = err && typeof err === "object" ? String(err.name || "") : "";
  const testo = typeof err === "string" ? err : "";
  if (
    nome === "NotAllowedError" ||
    nome === "SecurityError" ||
    /permission/i.test(testo)
  ) {
    return "permesso-negato";
  }
  return "no-camera";
}

/**
 * Elenca le fotocamere del dispositivo (chiede il permesso all'utente).
 * Da chiamare su gesto utente (pagina Impostazioni).
 *
 * @returns {Promise<Array<{id: string, label: string}>>}
 * @throws {ScannerError} 'no-libreria' | 'permesso-negato' | 'no-camera'
 */
export async function enumeraCamere() {
  let Html5Qrcode;
  try {
    Html5Qrcode = await caricaLibreria();
  } catch {
    throw new ScannerError(
      "Impossibile caricare la libreria di scansione. Verifica la connessione e riprova.",
      "no-libreria",
    );
  }

  let devices;
  try {
    devices = await Html5Qrcode.getCameras();
  } catch (err) {
    throw new ScannerError(
      "Accesso alla fotocamera negato o non disponibile. Consenti l'accesso alla fotocamera nelle impostazioni del browser e riprova.",
      classificaErroreCamera(err),
    );
  }

  if (!Array.isArray(devices) || devices.length === 0) {
    throw new ScannerError("Nessuna fotocamera disponibile su questo dispositivo.", "no-camera");
  }

  return devices.map((d) => ({
    id: d.id,
    label: typeof d.label === "string" ? d.label : "",
  }));
}

// ---------------------------------------------------------------------------
// Scansione live
// ---------------------------------------------------------------------------

/** Istanza Html5Qrcode attiva (una sola per volta) e timeout di sicurezza. */
let activeScanner = null;
let activeTimeoutId = null;

/**
 * Contatore di "generazioni": ogni stopScan/startScan lo incrementa, così una
 * startScan ancora in corso (await della libreria o della camera) si accorge di
 * essere stata superata/annullata e non lascia la camera accesa.
 */
let generazione = 0;

/** Ferma e libera un'istanza, ignorando gli errori (può essere già ferma). */
async function fermaIstanza(scanner) {
  if (!scanner) return;
  try {
    await scanner.stop();
  } catch {
    /* già fermo o mai avviato */
  }
  try {
    await scanner.clear?.();
  } catch {
    /* DOM già smontato */
  }
}

/**
 * Messaggio in italiano per un codice d'errore di startScan, da mostrare
 * nella UI (con invito all'inserimento manuale del codice).
 * @param {"TIMEOUT"|"CAMERA_ERROR"|"LIBRARY_ERROR"|string} codice
 * @returns {string}
 */
export function messaggioErroreScanner(codice) {
  switch (codice) {
    case "TIMEOUT":
      return "Nessun codice letto entro 30 secondi: la fotocamera è stata spenta. Riprova avvicinando il codice oppure inseriscilo a mano.";
    case "LIBRARY_ERROR":
      return "Impossibile caricare lo scanner (connessione assente?). Inserisci il codice a mano.";
    default:
      return "Impossibile avviare la fotocamera. Consenti l'accesso alla fotocamera nelle impostazioni del browser oppure inserisci il codice a mano.";
  }
}

/**
 * Indica se è in corso (o in avvio) una scansione.
 * @returns {boolean}
 */
export function scansioneAttiva() {
  return activeScanner !== null;
}

/**
 * Ferma la scansione, azzera il timeout e l'istanza. Sicuro da chiamare sempre.
 * @returns {Promise<void>}
 */
export async function stopScan() {
  generazione += 1;
  if (activeTimeoutId !== null) {
    clearTimeout(activeTimeoutId);
    activeTimeoutId = null;
  }
  const scanner = activeScanner;
  activeScanner = null;
  await fermaIstanza(scanner);
}

/**
 * Avvia la scansione live nel contenitore indicato.
 *
 * Il contenitore deve essere un <div> con id, VISIBILE (non display:none) al
 * momento della chiamata: mostrarlo prima di chiamare startScan.
 *
 * @param {string} containerId id del <div> in cui montare lo stream
 * @param {(testo: string) => void} onSuccess prima lettura valida (scanner già fermo)
 * @param {(codice: "TIMEOUT"|"CAMERA_ERROR"|"LIBRARY_ERROR") => void} onError
 * @param {number[]} [formats] valori di Html5QrcodeSupportedFormats
 * @returns {Promise<void>} risolta quando lo scanner è partito (o ha fallito)
 */
export async function startScan(
  containerId,
  onSuccess,
  onError,
  formats = DEFAULT_FORMATS,
) {
  // Evita due istanze attive sullo stesso stream ("camera in uso").
  await stopScan();
  const mia = ++generazione;
  const annullata = () => mia !== generazione;

  let Html5Qrcode;
  try {
    Html5Qrcode = await caricaLibreria();
  } catch {
    if (!annullata()) onError?.("LIBRARY_ERROR");
    return;
  }
  if (annullata()) return;

  // Camera: prima la preferita (se c'è), poi sempre il ripiego sulla posteriore.
  const preferita = cameraPreferita();
  const tentativi = preferita
    ? [{ deviceId: { exact: preferita } }, { facingMode: "environment" }]
    : [{ facingMode: "environment" }];

  // formatsToSupport va nel COSTRUTTORE: html5-qrcode 2.3.8 lo ignora se lo si
  // passa a start().
  const formatiCopia = Array.isArray(formats) ? [...formats] : [...DEFAULT_FORMATS];
  const scanConfig = {
    fps: 10,
    qrbox: { width: 250, height: 250 },
    formatsToSupport: formatiCopia,
  };

  let scanner = null;
  let avviato = false;

  for (const cameraConfig of tentativi) {
    if (annullata()) return;

    scanner = new Html5Qrcode(containerId, {
      formatsToSupport: formatiCopia,
      verbose: false,
    });
    activeScanner = scanner;

    // Prima lettura valida: spegne tutto e poi avvisa la pagina, una volta sola.
    let gestita = false;
    const istanza = scanner;
    const onDecoded = async (testo) => {
      if (gestita || istanza !== activeScanner) return;
      gestita = true;
      await stopScan();
      onSuccess?.(testo);
    };
    // Frame senza codice: non è un errore, la libreria lo invoca di continuo.
    const onFrame = () => {};

    try {
      await scanner.start(cameraConfig, scanConfig, onDecoded, onFrame);
      avviato = true;
      break;
    } catch {
      // Questo tentativo è fallito: libera l'istanza e prova il successivo.
      if (activeScanner === istanza) activeScanner = null;
      await fermaIstanza(istanza);
      scanner = null;
    }
  }

  if (!avviato) {
    if (!annullata()) onError?.("CAMERA_ERROR");
    return;
  }

  // stopScan() chiamata mentre la camera partiva: non lasciarla accesa.
  if (annullata()) {
    if (activeScanner === scanner) activeScanner = null;
    await fermaIstanza(scanner);
    return;
  }

  // Timeout di sicurezza: senza, la camera resterebbe accesa all'infinito.
  activeTimeoutId = setTimeout(() => {
    activeTimeoutId = null;
    void stopScan();
    onError?.("TIMEOUT");
  }, TIMEOUT_SCANSIONE_MS);
}

export default {
  HTML5_QRCODE_ESM_URL,
  CHIAVE_CAMERA_PREFERITA,
  TIMEOUT_SCANSIONE_MS,
  FORMATI,
  DEFAULT_FORMATS,
  ScannerError,
  cameraPreferita,
  salvaCameraPreferita,
  enumeraCamere,
  startScan,
  stopScan,
  scansioneAttiva,
  messaggioErroreScanner,
};
