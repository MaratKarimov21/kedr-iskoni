export default function App() {
  return (
    <main className="relative flex h-full w-full items-center justify-center overflow-hidden bg-taiga-twilight text-timber-cream">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(900px 560px at 72% 18%, rgba(217, 138, 60, 0.16), transparent 60%), radial-gradient(700px 500px at 14% 84%, rgba(82, 107, 86, 0.22), transparent 65%)',
        }}
      />

      <section className="glass-panel relative z-10 mx-4 w-full max-w-xl px-8 py-10 sm:px-12 sm:py-12">
        <p className="eyebrow">Кедр × Искони · Загородный квартал</p>
        <h1 className="display-title mt-4 text-4xl sm:text-5xl">
          Интерактивный 3D-квартал и конфигуратор домов
        </h1>
        <div className="glass-divider my-6" />
        <p className="max-w-md text-sm leading-relaxed text-frost-mist">
          Каркас приложения готов. Сцена «Синего часа», архитектурные паспорта и
          конфигуратор проектов подключаются следующими модулями.
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-3">
          <span className="metric-mono rounded-full border border-cedar-amber/40 bg-cedar-amber/10 px-3 py-1 text-[11px] uppercase tracking-[0.16em] text-cedar-amber-bright">
            Vite · React 19 · R3F
          </span>
          <span className="metric-mono rounded-full border border-timber-cream/10 bg-smoked-bark/70 px-3 py-1 text-[11px] uppercase tracking-[0.16em] text-frost-mist">
            Editorial Siberian
          </span>
        </div>
      </section>
    </main>
  );
}
