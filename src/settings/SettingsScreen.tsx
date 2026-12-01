import { useEffect, useRef, useState } from 'react';
import { currentApiKey, deleteApiKey, loadApiKey, saveApiKey, updateSettings, useSettings, type AiModel, type Theme } from '../db/settings';
import { exportBackup, importBackup } from '../db/backup';
import { englishVoices, loadVoices, speak, speechSupported } from '../audio/speak';
import { localTranslatorStatus, prepareLocalTranslator, type LocalTranslatorStatus } from '../lookup/providers/browserTranslator';
import { testApiKey } from '../ai/explain';
import { AI_MODELS } from '../ai/provider';
import { Button, Section } from '../app/ui';

const THEMES: { id: Theme; label: string }[] = [
  { id: 'sepia', label: 'Sepia' },
  { id: 'light', label: 'Terang' },
  { id: 'dark', label: 'Gelap' },
];

function TranslatorSetting() {
  const [status, setStatus] = useState<LocalTranslatorStatus | 'checking'>('checking');
  const [progress, setProgress] = useState<number | null>(null);
  useEffect(() => {
    void localTranslatorStatus().then(setStatus);
  }, []);
  const text: Record<string, string> = {
    checking: 'Memeriksa…',
    unsupported: 'Browser ini tidak punya penerjemah bawaan. Terjemahan memakai MyMemory (online, kuota harian).',
    unavailable: 'Penerjemah bawaan tidak tersedia untuk Inggris → Indonesia di perangkat ini. Terjemahan memakai MyMemory.',
    downloadable: 'Penerjemah bawaan Inggris → Indonesia bisa diunduh (gratis, tanpa kuota, jalan offline).',
    downloading: 'Sedang mengunduh penerjemah bawaan…',
    available: 'Penerjemah bawaan aktif: terjemahan dilakukan di perangkat, gratis dan tanpa kuota.',
  };
  return (
    <div>
      <p className="text-sm">{text[status]}</p>
      {status === 'downloadable' && (
        <Button
          className="mt-2"
          onClick={async () => {
            setStatus('downloading');
            try {
              await prepareLocalTranslator((f) => setProgress(f));
              setStatus(await localTranslatorStatus());
            } catch {
              setStatus('unavailable');
            }
          }}
        >
          Unduh penerjemah bawaan
        </Button>
      )}
      {status === 'downloading' && progress !== null && <p className="text-xs text-muted">{Math.round(progress * 100)}%</p>}
    </div>
  );
}

function VoiceSetting() {
  const settings = useSettings();
  const [voices, setVoices] = useState<SpeechSynthesisVoice[] | null>(null);
  useEffect(() => {
    void loadVoices().then((v) => setVoices(englishVoices(v)));
  }, []);
  if (!speechSupported()) return <p className="text-sm text-muted">Browser ini tidak mendukung suara.</p>;
  if (voices === null) return <p className="text-sm text-muted">Memuat daftar suara…</p>;
  return (
    <div className="space-y-3">
      {voices.length === 0 ? (
        <p className="text-sm text-amber-700">
          Tidak ada suara bahasa Inggris. Tambahkan di Windows: Pengaturan → Waktu &amp; bahasa → Ucapan → Tambahkan suara → English (United States), lalu buka ulang browser.
        </p>
      ) : (
        <label className="block text-sm">
          Suara
          <select value={settings.voiceURI} onChange={(e) => void updateSettings({ voiceURI: e.target.value })} className="mt-1 block w-full rounded border border-line bg-bg px-2 py-1.5">
            <option value="">Otomatis ({voices[0]?.name})</option>
            {voices.map((v) => (
              <option key={v.voiceURI} value={v.voiceURI}>
                {v.name} ({v.lang}){v.localService ? '' : ' · online'}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="block text-sm">
        Kecepatan: {settings.speechRate.toFixed(2)}×
        <input type="range" min={0.5} max={1.3} step={0.05} value={settings.speechRate} onChange={(e) => void updateSettings({ speechRate: Number(e.target.value) })} className="block w-full" />
      </label>
      <Button onClick={() => void speak('She decided not to give up, even when it got hard.', { voiceURI: settings.voiceURI, rate: settings.speechRate })}>Coba suara</Button>
    </div>
  );
}

function AiSetting() {
  const settings = useSettings();
  const [key, setKey] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void loadApiKey().then((k) => setHasKey(Boolean(k)));
  }, []);

  async function save() {
    const k = key.trim();
    if (!k) return;
    setBusy(true);
    setMessage(null);
    const r = await testApiKey(k);
    setBusy(false);
    setMessage({ ok: r.ok, text: r.ok ? 'Key berfungsi dan disimpan.' : r.message });
    if (r.ok) {
      await saveApiKey(k, settings.rememberKey);
      setHasKey(true);
      setKey('');
    }
  }

  return (
    <div className="space-y-3 text-sm">
      <p>
        Opsional. Dengan API key Claude milikmu, tombol <strong>Jelaskan dengan AI</strong> memberi arti sesuai konteks kalimat, penjelasan, dan contoh tambahan. Biaya ditagih ke akun Anthropic-mu per pemakaian (perkiraan kasar ±$0,01–0,02 per penjelasan dengan Opus, jauh lebih murah dengan Haiku).
      </p>
      <label className="block">
        Model
        <select value={settings.aiModel} onChange={(e) => void updateSettings({ aiModel: e.target.value as AiModel })} className="mt-1 block w-full rounded border border-line bg-bg px-2 py-1.5">
          {AI_MODELS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label} — {m.price}
            </option>
          ))}
        </select>
      </label>
      {settings.aiModel !== 'claude-haiku-5-5' && (
        <p className="text-xs text-muted">Jika model menolak sebuah permintaan, Claude otomatis mencoba model cadangan; biayanya mengikuti model cadangan itu.</p>
      )}
      {hasKey ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded bg-soft px-2 py-1">API key tersimpan {settings.rememberKey ? 'di perangkat ini' : 'sampai tab ditutup'}</span>
          <Button
            variant="danger"
            onClick={async () => {
              await deleteApiKey();
              setHasKey(false);
              setMessage(null);
            }}
          >
            Hapus key
          </Button>
        </div>
      ) : (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <input
            type="password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder="sk-ant-…"
            autoComplete="off"
            aria-label="API key Claude"
            className="min-w-60 flex-1 rounded border border-line bg-bg px-2 py-1.5"
          />
          <Button type="submit" variant="primary" disabled={busy || !key.trim()}>
            {busy ? 'Mengetes…' : 'Tes & simpan'}
          </Button>
        </form>
      )}
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={settings.rememberKey}
          onChange={async (e) => {
            const remember = e.target.checked;
            await updateSettings({ rememberKey: remember });
            const current = currentApiKey();
            if (current) await saveApiKey(current, remember);
          }}
        />
        Ingat key di perangkat ini (jika tidak dicentang, key hilang saat tab ditutup)
      </label>
      {message && <p className={message.ok ? 'text-green-700' : 'text-red-700'}>{message.text}</p>}
      <p className="rounded border border-amber-300 p-2 text-xs">
        Key disimpan di browser ini, bukan di server. Siapa pun yang memakai akun Windows ini bisa mengaksesnya. Sebaiknya buat key khusus untuk aplikasi ini dengan batas biaya bulanan di console Anthropic. Kata, frasa, dan kalimat yang kamu minta dijelaskan dikirim ke Anthropic.
      </p>
    </div>
  );
}

function DataSetting() {
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    void navigator.storage?.persisted?.().then(setPersisted);
  }, []);

  async function doExport() {
    const json = await exportBackup();
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `baca-belajar-cadangan-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMessage({ ok: true, text: 'Cadangan dibuat. Simpan file-nya di tempat aman.' });
  }

  async function doImport(file: File) {
    try {
      const s = await importBackup(await file.text());
      setMessage({ ok: true, text: `Cadangan digabung: ${s.terms} kata, ${s.contexts} kalimat, ${s.cards} kartu, ${s.reviewLogs} riwayat ulasan.` });
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : 'Gagal membaca cadangan.' });
    }
  }

  return (
    <div className="space-y-3 text-sm">
      <p>Semua data (buku, kata, kartu) hanya ada di browser ini. Buat cadangan secara berkala; file buku tidak ikut, jadi simpan EPUB-mu sendiri.</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void doExport()}>Ekspor cadangan</Button>
        <Button onClick={() => fileRef.current?.click()}>Impor cadangan</Button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void doImport(f);
            e.target.value = '';
          }}
        />
      </div>
      {message && <p className={message.ok ? 'text-green-700' : 'text-red-700'}>{message.text}</p>}
      {persisted === false && (
        <p className="text-xs text-muted">
          Browser belum menjamin data tidak dihapus saat ruang disk penuh.{' '}
          <button type="button" className="underline" onClick={() => void navigator.storage.persist().then(setPersisted)}>
            Minta penyimpanan permanen
          </button>
        </p>
      )}
      {persisted && <p className="text-xs text-muted">Penyimpanan permanen aktif.</p>}
    </div>
  );
}

export function SettingsScreen() {
  const settings = useSettings();
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold">Pengaturan</h1>

      <Section title="Tampilan">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm">
            Tema
            <select value={settings.theme} onChange={(e) => void updateSettings({ theme: e.target.value as Theme })} className="mt-1 block w-full rounded border border-line bg-bg px-2 py-1.5">
              {THEMES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            Ukuran huruf: {settings.fontSize}px
            <input type="range" min={14} max={32} value={settings.fontSize} onChange={(e) => void updateSettings({ fontSize: Number(e.target.value) })} className="block w-full" />
          </label>
          <label className="block text-sm">
            Jarak baris: {settings.lineHeight.toFixed(1)}
            <input type="range" min={1.3} max={2.2} step={0.1} value={settings.lineHeight} onChange={(e) => void updateSettings({ lineHeight: Number(e.target.value) })} className="block w-full" />
          </label>
          <div className="space-y-1 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={settings.highlightNew} onChange={(e) => void updateSettings({ highlightNew: e.target.checked })} />
              Warnai kata baru (biru)
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={settings.highlightLearning} onChange={(e) => void updateSettings({ highlightLearning: e.target.checked })} />
              Warnai kata yang sedang dipelajari (kuning)
            </label>
          </div>
        </div>
      </Section>

      <Section title="Suara">
        <VoiceSetting />
      </Section>

      <Section title="Terjemahan">
        <TranslatorSetting />
        <label className="mt-4 block text-sm">
          Email untuk MyMemory (opsional)
          <input
            type="email"
            defaultValue={settings.myMemoryEmail}
            onBlur={(e) => void updateSettings({ myMemoryEmail: e.target.value.trim() })}
            placeholder="nama@contoh.com"
            className="mt-1 block w-full rounded border border-line bg-bg px-2 py-1.5"
          />
          <span className="text-xs text-muted">Menaikkan kuota gratis dari ±5.000 menjadi ±50.000 karakter per hari. Email ini dikirim ke MyMemory bersama setiap permintaan terjemahan.</span>
        </label>
      </Section>

      <Section title="Flashcard">
        <label className="block text-sm">
          Kartu baru per hari
          <input
            type="number"
            min={0}
            max={200}
            value={settings.newCardsPerDay}
            onChange={(e) => void updateSettings({ newCardsPerDay: Math.max(0, Math.min(200, Number(e.target.value) || 0)) })}
            className="mt-1 block w-28 rounded border border-line bg-bg px-2 py-1.5"
          />
        </label>
        <p className="mt-2 text-xs text-muted">Setiap kata yang ditandai "Belajar" mendapat dua kartu: tebak arti, dan isi bagian kosong di kalimat aslinya. Jadwal ulangan memakai FSRS.</p>
      </Section>

      <Section title="AI (opsional)">
        <AiSetting />
      </Section>

      <Section title="Data & cadangan">
        <DataSetting />
      </Section>

      <Section title="Privasi & sumber">
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>Kata yang kamu klik dikirim ke Free Dictionary API (dictionaryapi.dev) dan Wiktionary untuk definisi.</li>
          <li>Kata/kalimat yang diterjemahkan dikirim ke MyMemory, kecuali jika penerjemah bawaan browser aktif.</li>
          <li>Tombol "Cari contoh lain" mengirim kata ke Tatoeba (kalimat berlisensi CC BY 2.0 FR).</li>
          <li>AI hanya dipakai saat kamu menekan tombolnya, dan hanya jika ada API key.</li>
          <li>Definisi dari Wiktionary berlisensi CC BY-SA. Hasil pencarian disimpan sementara di perangkat agar tidak perlu dicari ulang.</li>
        </ul>
      </Section>
    </div>
  );
}
