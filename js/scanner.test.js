// Test del modulo scanner (startScan/stopScan) con html5-qrcode mockato.
//
// La libreria vera (CDN + fotocamera) non è eseguibile in Node: si mocka il
// modulo importato dinamicamente e si verifica la logica del nostro codice:
// scelta camera con ripiego, formati, timeout, stop prima di onSuccess, nessuna
// istanza doppia.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const h = vi.hoisted(() => {
  const istanze = [];
  const stato = { startImpl: null };
  class Html5Qrcode {
    constructor(id, cfg) {
      this.id = id;
      this.cfg = cfg;
      this.start = vi.fn((...args) =>
        stato.startImpl ? stato.startImpl(this, ...args) : Promise.resolve(),
      );
      this.stop = vi.fn(() => Promise.resolve());
      this.clear = vi.fn();
      istanze.push(this);
    }
  }
  return { istanze, stato, Html5Qrcode };
});

vi.mock("https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/+esm", () => ({
  Html5Qrcode: h.Html5Qrcode,
}));

import {
  startScan,
  stopScan,
  scansioneAttiva,
  DEFAULT_FORMATS,
  FORMATI,
  TIMEOUT_SCANSIONE_MS,
  CHIAVE_CAMERA_PREFERITA,
  cameraPreferita,
  salvaCameraPreferita,
} from "./scanner.js";

/** localStorage finto in memoria. */
function stubStorage(iniziale = {}) {
  const m = new Map(Object.entries(iniziale));
  vi.stubGlobal("localStorage", {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  });
}

beforeEach(() => {
  h.istanze.length = 0;
  h.stato.startImpl = null;
  stubStorage();
});

afterEach(async () => {
  await stopScan();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("formati", () => {
  it("usa i valori numerici corretti dell'enum (CODE_39 = 3, non 1)", () => {
    expect(FORMATI.CODE_39).toBe(3);
    expect(FORMATI.CODE_128).toBe(5);
    expect(FORMATI.EAN_13).toBe(9);
    expect(FORMATI.QR_CODE).toBe(0);
    expect(DEFAULT_FORMATS).not.toContain(1); // 1 = AZTEC, non richiesto
  });
});

describe("startScan — avvio", () => {
  it("costruisce lo scanner sul containerId giusto passando i formati al COSTRUTTORE", async () => {
    await startScan("box", vi.fn(), vi.fn());
    expect(h.istanze).toHaveLength(1);
    expect(h.istanze[0].id).toBe("box");
    expect(h.istanze[0].cfg.formatsToSupport).toEqual([...DEFAULT_FORMATS]);
    expect(scansioneAttiva()).toBe(true);
  });

  it("accetta formati personalizzati", async () => {
    await startScan("box", vi.fn(), vi.fn(), [FORMATI.CODE_128, FORMATI.EAN_13]);
    expect(h.istanze[0].cfg.formatsToSupport).toEqual([5, 9]);
  });

  it("senza preferenza usa la camera posteriore (facingMode environment)", async () => {
    await startScan("box", vi.fn(), vi.fn());
    expect(h.istanze[0].start.mock.calls[0][0]).toEqual({ facingMode: "environment" });
  });

  it("passa fps 10 e qrbox 250x250", async () => {
    await startScan("box", vi.fn(), vi.fn());
    const cfg = h.istanze[0].start.mock.calls[0][1];
    expect(cfg.fps).toBe(10);
    expect(cfg.qrbox).toEqual({ width: 250, height: 250 });
  });
});

describe("startScan — scelta camera", () => {
  it("usa la camera preferita salvata con deviceId exact", async () => {
    stubStorage({ [CHIAVE_CAMERA_PREFERITA]: "cam-123" });
    await startScan("box", vi.fn(), vi.fn());
    expect(h.istanze[0].start.mock.calls[0][0]).toEqual({ deviceId: { exact: "cam-123" } });
  });

  it("se la preferita fallisce ripiega su facingMode environment", async () => {
    stubStorage({ [CHIAVE_CAMERA_PREFERITA]: "cam-vecchia" });
    h.stato.startImpl = (inst, camera) =>
      camera.deviceId ? Promise.reject(new Error("OverconstrainedError")) : Promise.resolve();
    const onError = vi.fn();
    await startScan("box", vi.fn(), onError);
    expect(h.istanze).toHaveLength(2);
    expect(h.istanze[1].start.mock.calls[0][0]).toEqual({ facingMode: "environment" });
    expect(onError).not.toHaveBeenCalled();
    expect(scansioneAttiva()).toBe(true);
  });

  it("CAMERA_ERROR quando start rifiuta anche col ripiego, e libera l'istanza", async () => {
    h.stato.startImpl = () => Promise.reject(new Error("NotAllowedError"));
    const onError = vi.fn();
    await startScan("box", vi.fn(), onError);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith("CAMERA_ERROR");
    expect(scansioneAttiva()).toBe(false);
  });
});

describe("startScan — lettura", () => {
  it("alla prima lettura ferma lo scanner e POI chiama onSuccess", async () => {
    const ordine = [];
    const onSuccess = vi.fn(() => ordine.push("success"));
    await startScan("box", onSuccess, vi.fn());
    const inst = h.istanze[0];
    inst.stop.mockImplementation(async () => {
      ordine.push("stop");
    });

    await inst.start.mock.calls[0][2]("8001234567890");

    expect(ordine).toEqual(["stop", "success"]);
    expect(onSuccess).toHaveBeenCalledWith("8001234567890");
    expect(scansioneAttiva()).toBe(false);
  });

  it("letture ripetute dello stesso frame non richiamano onSuccess più volte", async () => {
    const onSuccess = vi.fn();
    await startScan("box", onSuccess, vi.fn());
    const decoded = h.istanze[0].start.mock.calls[0][2];
    await Promise.all([decoded("A"), decoded("A"), decoded("A")]);
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it("il callback dei frame senza codice è una funzione vuota che non lancia", async () => {
    await startScan("box", vi.fn(), vi.fn());
    const onFrame = h.istanze[0].start.mock.calls[0][3];
    expect(typeof onFrame).toBe("function");
    expect(() => onFrame("no code")).not.toThrow();
  });
});

describe("startScan — timeout di sicurezza", () => {
  it("onError('TIMEOUT') a 30 s, non prima di 29.999 s", async () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    await startScan("box", vi.fn(), onError);

    await vi.advanceTimersByTimeAsync(TIMEOUT_SCANSIONE_MS - 1);
    expect(onError).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(onError).toHaveBeenCalledWith("TIMEOUT");
    expect(h.istanze[0].stop).toHaveBeenCalled();
    expect(scansioneAttiva()).toBe(false);
  });

  it("nessun TIMEOUT se il codice è stato letto", async () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    await startScan("box", vi.fn(), onError);
    await h.istanze[0].start.mock.calls[0][2]("X");
    await vi.advanceTimersByTimeAsync(TIMEOUT_SCANSIONE_MS * 2);
    expect(onError).not.toHaveBeenCalled();
  });

  it("nessun TIMEOUT se lo scanner è stato fermato", async () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    await startScan("box", vi.fn(), onError);
    await stopScan();
    await vi.advanceTimersByTimeAsync(TIMEOUT_SCANSIONE_MS * 2);
    expect(onError).not.toHaveBeenCalled();
  });
});

describe("istanze e stop", () => {
  it("una nuova startScan ferma lo scanner precedente ancora attivo", async () => {
    await startScan("box1", vi.fn(), vi.fn());
    const prima = h.istanze[0];
    await startScan("box2", vi.fn(), vi.fn());
    expect(prima.stop).toHaveBeenCalled();
    expect(h.istanze[1].id).toBe("box2");
  });

  it("stopScan senza scansione attiva non lancia", async () => {
    await expect(stopScan()).resolves.toBeUndefined();
    await expect(stopScan()).resolves.toBeUndefined();
  });

  it("stopScan non lancia se scanner.stop() rifiuta (già fermo)", async () => {
    await startScan("box", vi.fn(), vi.fn());
    h.istanze[0].stop.mockRejectedValue(new Error("not running"));
    await expect(stopScan()).resolves.toBeUndefined();
    expect(scansioneAttiva()).toBe(false);
  });

  it("stopScan durante l'avvio della camera spegne lo stream quando parte", async () => {
    let completa;
    h.stato.startImpl = () => new Promise((res) => (completa = res));
    const onSuccess = vi.fn();
    const onError = vi.fn();
    const avvio = startScan("box", onSuccess, onError);
    // Aspetta che la camera sia effettivamente in fase di avvio.
    await vi.waitFor(() => expect(h.istanze[0]?.start).toHaveBeenCalled());
    await stopScan();
    completa();
    await avvio;
    expect(h.istanze[0].stop).toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(scansioneAttiva()).toBe(false);
  });
});

describe("preferenza fotocamera", () => {
  it("salva, legge e rimuove l'id", () => {
    expect(cameraPreferita()).toBeNull();
    salvaCameraPreferita("abc");
    expect(cameraPreferita()).toBe("abc");
    salvaCameraPreferita(null);
    expect(cameraPreferita()).toBeNull();
  });
});
