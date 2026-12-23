import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import {
  CalendarCheck2,
  Check,
  Copy,
  MapPin,
  Package,
  Printer,
  Send,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import { analyzePlotFit } from '@/domain/custom-generator';
import {
  FACADE_COLORS,
  FOUNDATION_TYPES,
  ROOF_COLORS,
  ROOF_MATERIALS,
  TRIM_COLORS,
  WALL_SYSTEMS,
} from '@/domain/materials';
import { estimateHouseCost, formatRub } from '@/domain/pricing';
import { playDraftingTickSound, playWoodClickSound } from '@/engine/audio';
import { useSceneStore } from '@/store';
import { useActiveHouseContext } from '../hooks/useActiveHouseContext';
import {
  SEASON_LABELS_RU,
  copyTextToClipboard,
  formatCardinalRu,
  formatDecimalRu,
  formatShrinkageRu,
  formatSunTimeRu,
} from '../utils/formatters';
import { BlueprintSvgPlan } from './BlueprintSvgPlan';

type ConciergeOption = 'sample_box' | 'site_visit';

export function ArchitecturalPassportModal() {
  const { isCustom, blueprint, config } = useActiveHouseContext();

  const season = useSceneStore((s) => s.season);
  const sunHour = useSceneStore((s) => s.sunHour);
  const compassAzimuthDeg = useSceneStore((s) => s.compassAzimuthDeg);
  const customParams = useSceneStore((s) => s.customParams);
  const activeMilestoneStage = useSceneStore((s) => s.activeMilestoneStage);
  const capturedSnapshotDataUrl = useSceneStore((s) => s.capturedSnapshotDataUrl);
  const setPassportModalOpen = useSceneStore((s) => s.setPassportModalOpen);
  const getShareableUrl = useSceneStore((s) => s.getShareableUrl);

  const [copiedLink, setCopiedLink] = useState(false);
  const [conciergeOption, setConciergeOption] = useState<ConciergeOption>('sample_box');
  const [contactInput, setContactInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [submittedCode, setSubmittedCode] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPassportModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setPassportModalOpen]);

  const pricing = useMemo(
    () => estimateHouseCost(blueprint, config, activeMilestoneStage),
    [blueprint, config, activeMilestoneStage],
  );

  const plotFit = useMemo(
    () => (isCustom ? analyzePlotFit(customParams, blueprint) : null),
    [isCustom, customParams, blueprint],
  );

  const shareUrl = useMemo(() => getShareableUrl(), [getShareableUrl]);
  const passportCode = useMemo(() => {
    const hashPart = shareUrl.split('#cfg=')[1] ?? 'KEDR2026';
    return `KI-${hashPart.slice(0, 8).toUpperCase()}`;
  }, [shareUrl]);

  const wallSpec = WALL_SYSTEMS[config.wallSystem];
  const facadeSpec = FACADE_COLORS[config.facadeColor];
  const roofColorSpec = ROOF_COLORS[config.roofColor];
  const roofMatSpec = ROOF_MATERIALS[config.roofMaterial];
  const trimSpec = TRIM_COLORS[config.trimColor];
  const foundationSpec = FOUNDATION_TYPES[config.foundationType];
  const cardinal = formatCardinalRu(compassAzimuthDeg);

  const handleCopyUrl = useCallback(async () => {
    playDraftingTickSound();
    const hashIdx = shareUrl.indexOf('#');
    if (hashIdx !== -1 && typeof window !== 'undefined') {
      window.location.hash = shareUrl.slice(hashIdx);
    }
    await copyTextToClipboard(shareUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2800);
  }, [shareUrl]);

  const handlePrintPdf = useCallback(() => {
    playWoodClickSound();
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  }, []);

  const handleConciergeSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (contactInput.trim().length < 3) {
      return;
    }
    playWoodClickSound();
    const suffix = String(Math.floor(1000 + Math.random() * 9000));
    setSubmittedCode(
      conciergeOption === 'sample_box' ? `BOX-${suffix}` : `TOUR-${suffix}`,
    );
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.22 }}
      onClick={() => setPassportModalOpen(false)}
      className="pointer-events-auto fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-taiga-twilight/82 p-3 backdrop-blur-md sm:p-6 print:static print:block print:h-auto print:overflow-visible print:bg-white print:p-0"
    >
      <motion.article
        role="dialog"
        aria-modal="true"
        aria-label="Архитектурный паспорт конфигурации Кедр × Искони"
        initial={{ opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 12, scale: 0.98 }}
        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
        onClick={(e) => e.stopPropagation()}
        className="glass-panel my-auto w-full max-w-[960px] p-5 sm:p-8 print:max-w-none print:border-0 print:p-0"
      >
        {/* Top Interactive Action Bar (Hidden in Print) */}
        <div
          data-print="hide"
          className="no-print mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-timber-cream/12 pb-4"
        >
          <div className="flex items-center gap-2">
            <span className="metric-mono rounded-lg border border-cedar-amber/40 bg-cedar-amber/15 px-2.5 py-1 text-[11px] font-semibold text-cedar-amber-bright">
              № {passportCode}
            </span>
            <span className="text-xs text-frost-mist">Готов к печати A4 и сохранению в PDF</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyUrl}
              className="flex items-center gap-1.5 rounded-xl border border-timber-cream/15 bg-smoked-bark/75 px-3 py-2 text-xs text-timber-cream transition-colors hover:border-cedar-amber/50"
            >
              {copiedLink ? (
                <Check strokeWidth={1.6} className="h-3.5 w-3.5 text-cedar-amber-bright" />
              ) : (
                <Copy strokeWidth={1.5} className="h-3.5 w-3.5 text-cedar-amber-bright" />
              )}
              <span>{copiedLink ? '3D-ссылка скопирована' : 'Копировать 3D-ссылку'}</span>
            </button>

            <button
              type="button"
              onClick={handlePrintPdf}
              className="flex items-center gap-1.5 rounded-xl border border-cedar-amber-bright bg-cedar-amber px-4 py-2 text-xs font-semibold text-taiga-twilight transition-colors hover:bg-cedar-amber-bright"
            >
              <Printer strokeWidth={1.6} className="h-3.5 w-3.5" />
              <span>Скачать / Печать PDF</span>
            </button>

            <button
              type="button"
              onClick={() => setPassportModalOpen(false)}
              aria-label="Закрыть паспорт"
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-timber-cream/15 bg-smoked-bark/75 text-frost-mist hover:text-timber-cream"
            >
              <X strokeWidth={1.6} className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Printable Masthead */}
        <header className="print-avoid-break flex flex-col justify-between gap-4 border-b border-timber-cream/15 pb-5 sm:flex-row sm:items-end">
          <div>
            <p className="eyebrow text-[10px] tracking-[0.2em] text-cedar-amber-bright">
              АРХИТЕКТУРНЫЙ ПАСПОРТ КОНФИГУРАЦИИ · КЕДР × ИСКОНИ
            </p>
            <h1 className="display-title mt-2 text-3xl sm:text-4xl">
              {blueprint.nameRu.includes('м²')
                ? `Проект «${blueprint.nameRu}»`
                : `Проект «${blueprint.nameRu}» · ${blueprint.specs.totalAreaM2} м²`}
            </h1>
            <p className="mt-1 text-xs text-frost-mist">{blueprint.taglineRu}</p>
          </div>

          <div className="metric-mono text-left text-xs sm:text-right">
            <div className="font-semibold text-timber-cream">КЕДР × ИСКОНИ · С 1995</div>
            <div className="text-[11px] text-frost-mist">Шифр: {passportCode}</div>
            <div className="text-[11px] text-frost-mist">
              Оси: {blueprint.specs.dimensionsLabelRu} · {blueprint.specs.floors} эт.
            </div>
          </div>
        </header>

        {/* Section 1: Captured 3D Render + Financial & Specs Summary */}
        <section className="print-avoid-break mt-5 grid gap-4 md:grid-cols-12">
          <div className="overflow-hidden rounded-2xl border border-timber-cream/14 bg-smoked-bark/70 md:col-span-7">
            {capturedSnapshotDataUrl ? (
              <img
                src={capturedSnapshotDataUrl}
                alt={`3D-визуализация проекта ${blueprint.nameRu}`}
                className="h-full max-h-[300px] w-full object-cover"
              />
            ) : (
              <div className="flex h-[240px] flex-col items-center justify-center bg-gradient-to-br from-taiga-twilight via-smoked-bark to-cedar-amber/15 p-6 text-center">
                <svg
                  viewBox="0 0 120 72"
                  className="h-16 w-28 text-cedar-amber-bright"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M12 42 L60 12 L108 42 M22 36 V62 H98 V36 M48 62 V44 H72 V62"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinejoin="round"
                  />
                </svg>
                <p className="mt-2 font-serif text-lg text-timber-cream">
                  3D-макет «{blueprint.nameRu}»
                </p>
                <p className="metric-mono mt-0.5 text-[11px] text-frost-mist">
                  {SEASON_LABELS_RU[season]} · {formatSunTimeRu(sunHour)} · Север {Math.round(compassAzimuthDeg)}° ({cardinal.shortRu})
                </p>
              </div>
            )}
          </div>

          <div className="flex flex-col justify-between rounded-2xl border border-timber-cream/14 bg-smoked-bark/55 p-4 md:col-span-5">
            <div>
              <p className="eyebrow text-[10px]">Финансовый свод</p>
              <div className="mt-2">
                <div className="text-[11px] text-frost-mist">Комплектация «Тёплый контур»</div>
                <div className="metric-mono text-2xl font-semibold text-timber-cream">
                  {formatRub(pricing.totalWarmContourRub)}
                </div>
                <div className="metric-mono mt-0.5 text-xs text-frost-mist">
                  {formatRub(pricing.pricePerM2Rub)} / м² тёплой площади
                </div>
              </div>

              <div className="mt-3 border-t border-timber-cream/10 pt-3">
                <div className="text-[11px] text-frost-mist">Инженерия и отделка «Под ключ»</div>
                <div className="metric-mono text-base font-medium text-timber-cream">
                  {formatRub(pricing.totalTurnkeyRub)}
                </div>
                <div className="metric-mono mt-0.5 text-xs text-cedar-amber-bright">
                  Семейная ипотека 6%: ~{formatRub(pricing.monthlyMortgageEstimateRub)}/мес
                </div>
              </div>
            </div>

            <dl className="metric-mono mt-4 grid grid-cols-2 gap-1.5 border-t border-timber-cream/10 pt-3 text-[11px]">
              <div>
                <dt className="text-[10px] text-frost-mist">Тёплый контур</dt>
                <dd className="font-medium text-timber-cream">
                  {formatDecimalRu(blueprint.specs.warmAreaM2 ?? blueprint.specs.totalAreaM2, 1)} м²
                </dd>
              </div>
              <div>
                <dt className="text-[10px] text-frost-mist">Террасы и крыльца</dt>
                <dd className="font-medium text-timber-cream">
                  {formatDecimalRu(
                    blueprint.specs.terraceAndPorchAreaM2 ?? pricing.bom.terraceAreaM2,
                    1,
                  )}{' '}
                  м²
                </dd>
              </div>
              <div>
                <dt className="text-[10px] text-frost-mist">Спальни / с/у</dt>
                <dd className="font-medium text-timber-cream">
                  {blueprint.specs.bedrooms} сп. · {blueprint.specs.bathrooms} с/у
                </dd>
              </div>
              <div>
                <dt className="text-[10px] text-frost-mist">Инсоляция</dt>
                <dd className="font-medium text-timber-cream">
                  {SEASON_LABELS_RU[season]} · {formatSunTimeRu(sunHour)}
                </dd>
              </div>
            </dl>
          </div>
        </section>

        {/* Section 2: Pure Vector 2D Architectural Floorplans */}
        <section className="print-avoid-break mt-6">
          <div className="mb-2.5 flex items-baseline justify-between">
            <h2 className="font-serif text-xl font-medium text-timber-cream">
              Поэтажные архитектурные планы и экспликация
            </h2>
            <span className="metric-mono text-[11px] text-frost-mist">
              Габарит: {formatDecimalRu(blueprint.specs.overallWidthM, 2)} ×{' '}
              {formatDecimalRu(blueprint.specs.overallDepthM, 2)} м
            </span>
          </div>
          <BlueprintSvgPlan blueprint={blueprint} theme="paper" />
        </section>

        {/* Section 3: Wall System Anatomy & Colorway Specification */}
        <section className="print-avoid-break mt-6 grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-timber-cream/12 bg-smoked-bark/55 p-4">
            <div className="flex items-center justify-between">
              <p className="eyebrow text-[10px]">Стеновая система · {wallSpec.brandBadgeRu}</p>
              <span className="metric-mono text-xs font-semibold text-cedar-amber-bright">
                R = {formatDecimalRu(wallSpec.thermalResistanceR, 1)} м²·°C/Вт
              </span>
            </div>
            <h3 className="mt-1 font-serif text-lg font-medium text-timber-cream">
              {wallSpec.labelRu}
            </h3>
            <p className="metric-mono mt-0.5 text-[11px] text-frost-mist">
              Усадка {formatShrinkageRu(wallSpec.shrinkagePercent)} · Толщина{' '}
              {Math.round(wallSpec.thicknessM * 1000)} мм · Внутри +
              {formatDecimalRu(wallSpec.indoorTempAtMinus28C, 1)}°C при −28°C
            </p>

            {/* Proportional Layer Bar */}
            <div className="mt-3 flex h-5 w-full overflow-hidden rounded-lg border border-black/30">
              {wallSpec.layerAnatomy.map((layer, idx) => (
                <div
                  key={`${layer.nameRu}-${idx}`}
                  style={{
                    backgroundColor: layer.colorHex,
                    flexGrow: layer.thicknessMm,
                  }}
                  title={`${layer.nameRu} (${layer.thicknessMm} мм)`}
                  className="border-r border-black/25 last:border-r-0"
                />
              ))}
            </div>
            <ul className="mt-2.5 space-y-1 text-[11px] text-timber-cream/90">
              {wallSpec.layerAnatomy.map((layer, idx) => (
                <li key={idx} className="flex items-center justify-between gap-2">
                  <span className="truncate">
                    {idx + 1}. {layer.nameRu}
                  </span>
                  <span className="metric-mono shrink-0 text-frost-mist">
                    {layer.thicknessMm} мм
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-2xl border border-timber-cream/12 bg-smoked-bark/55 p-4">
            <p className="eyebrow text-[10px]">Спецификация отделки и материалов (BOM)</p>
            <div className="mt-2.5 grid grid-cols-2 gap-2 text-xs">
              <div className="flex items-center gap-2 rounded-xl border border-timber-cream/10 bg-taiga-twilight/40 p-2">
                <span
                  style={{ backgroundColor: facadeSpec.hex }}
                  className="h-6 w-6 shrink-0 rounded-md border border-white/20"
                />
                <div className="min-w-0">
                  <div className="text-[10px] text-frost-mist">Фасад</div>
                  <div className="truncate font-medium">{facadeSpec.labelRu}</div>
                </div>
              </div>

              <div className="flex items-center gap-2 rounded-xl border border-timber-cream/10 bg-taiga-twilight/40 p-2">
                <span
                  style={{ backgroundColor: roofColorSpec.hex }}
                  className="h-6 w-6 shrink-0 rounded-md border border-white/20"
                />
                <div className="min-w-0">
                  <div className="text-[10px] text-frost-mist">{roofMatSpec.shortLabelRu}</div>
                  <div className="truncate font-medium">
                    {roofColorSpec.labelRu} {roofColorSpec.ralCode ?? ''}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 rounded-xl border border-timber-cream/10 bg-taiga-twilight/40 p-2">
                <span
                  style={{ backgroundColor: trimSpec.hex }}
                  className="h-6 w-6 shrink-0 rounded-md border border-white/20"
                />
                <div className="min-w-0">
                  <div className="text-[10px] text-frost-mist">Наличники и свесы</div>
                  <div className="truncate font-medium">{trimSpec.labelRu}</div>
                </div>
              </div>

              <div className="flex items-center gap-2 rounded-xl border border-timber-cream/10 bg-taiga-twilight/40 p-2">
                <div className="min-w-0">
                  <div className="text-[10px] text-frost-mist">Фундамент</div>
                  <div className="truncate font-medium">{foundationSpec.shortLabelRu}</div>
                </div>
              </div>
            </div>

            {/* Physical BOM Volumes */}
            <dl className="metric-mono mt-3 grid grid-cols-4 gap-1.5 border-t border-timber-cream/10 pt-3 text-center text-[11px]">
              <div className="rounded-lg bg-taiga-twilight/35 p-1.5">
                <dt className="text-[9px] text-frost-mist">Древесина</dt>
                <dd className="mt-0.5 font-semibold">{formatDecimalRu(pricing.bom.wallVolumeM3, 1)} м³</dd>
              </div>
              <div className="rounded-lg bg-taiga-twilight/35 p-1.5">
                <dt className="text-[9px] text-frost-mist">Кровля</dt>
                <dd className="mt-0.5 font-semibold">{formatDecimalRu(pricing.bom.roofAreaM2, 1)} м²</dd>
              </div>
              <div className="rounded-lg bg-taiga-twilight/35 p-1.5">
                <dt className="text-[9px] text-frost-mist">Остекление</dt>
                <dd className="mt-0.5 font-semibold">{formatDecimalRu(pricing.bom.glazingAreaM2, 1)} м²</dd>
              </div>
              <div className="rounded-lg bg-taiga-twilight/35 p-1.5">
                <dt className="text-[9px] text-frost-mist">Утеплитель</dt>
                <dd className="mt-0.5 font-semibold">{formatDecimalRu(pricing.bom.insulationVolumeM3, 1)} м³</dd>
              </div>
            </dl>

            {plotFit && (
              <div className="mt-2.5 flex items-center justify-between rounded-xl border border-siberian-lichen/50 bg-siberian-lichen/14 px-3 py-2 text-[11px]">
                <span className="flex items-center gap-1.5">
                  <MapPin strokeWidth={1.5} className="h-3.5 w-3.5 text-cedar-amber-bright" />
                  <span>
                    Участок {plotFit.areaSotkas} сот. ({plotFit.lotWidthM}×{plotFit.lotDepthM} м)
                  </span>
                </span>
                <span className="metric-mono">
                  {plotFit.fitsWithinSnipSetbacks ? 'СНиП 5м/3м ОК' : 'Требует СПОЗУ'} · Свободно{' '}
                  {Math.round(plotFit.remainingFreeAreaM2)} м²
                </span>
              </div>
            )}
          </div>
        </section>

        {/* Section 4: 4-Stage Construction & Payment Schedule */}
        <section className="print-avoid-break mt-6">
          <h2 className="font-serif text-xl font-medium text-timber-cream">
            Календарный план строительства и поэтапного финансирования
          </h2>
          <div className="mt-2.5 grid gap-2 sm:grid-cols-4">
            {pricing.milestones.map((m) => (
              <div
                key={m.id}
                className="flex flex-col justify-between rounded-xl border border-timber-cream/12 bg-smoked-bark/55 p-3"
              >
                <div>
                  <div className="metric-mono flex items-center justify-between text-[10px] text-cedar-amber-bright">
                    <span>ЭТАП {m.stageIndex}</span>
                    <span>
                      {m.sharePercent}% · {m.durationDays} дн.
                    </span>
                  </div>
                  <div className="mt-1 text-xs font-medium text-timber-cream">{m.titleRu}</div>
                  {m.subtitleRu && (
                    <p className="mt-0.5 text-[10px] leading-snug text-frost-mist">
                      {m.subtitleRu}
                    </p>
                  )}
                </div>
                <div className="metric-mono mt-2.5 border-t border-timber-cream/10 pt-2 text-sm font-semibold text-timber-cream">
                  {formatRub(m.amountRub)}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Section 5: Shareable #cfg=... 3D Link Box */}
        <section className="print-avoid-break mt-6 rounded-2xl border border-timber-cream/14 bg-smoked-bark/60 p-4">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <p className="eyebrow text-[10px] text-cedar-amber-bright">
                Прямая 3D-ссылка на конфигурацию (#cfg=...)
              </p>
              <p className="mt-0.5 text-xs text-frost-mist">
                Откройте эту ссылку на любом устройстве — восстановится выбранный проект, порода дерева, цвет и сезон:
              </p>
              <div className="metric-mono mt-2 truncate rounded-lg border border-timber-cream/10 bg-taiga-twilight/70 px-3 py-1.5 text-[11px] text-timber-cream/90">
                {shareUrl}
              </div>
            </div>
            <button
              type="button"
              data-print="hide"
              onClick={handleCopyUrl}
              className="no-print flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-cedar-amber/55 bg-cedar-amber/18 px-4 py-2.5 text-xs font-medium text-cedar-amber-bright transition-colors hover:bg-cedar-amber/28"
            >
              {copiedLink ? (
                <Check strokeWidth={1.6} className="h-3.5 w-3.5" />
              ) : (
                <Copy strokeWidth={1.5} className="h-3.5 w-3.5" />
              )}
              <span>{copiedLink ? 'Скопировано' : 'Копировать ссылку'}</span>
            </button>
          </div>
        </section>

        {/* Section 6: O2O Concierge Switcher (Interactive on screen, hidden in print) */}
        <section
          data-print="hide"
          className="no-print mt-6 rounded-2xl border border-cedar-amber/40 bg-gradient-to-br from-cedar-amber/16 via-smoked-bark/85 to-taiga-twilight/95 p-5"
        >
          <p className="eyebrow text-[10px] text-cedar-amber-bright">
            Архитектурный консьерж · Знакомство с материей «Кедр × Искони»
          </p>

          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => {
                playDraftingTickSound();
                setConciergeOption('sample_box');
                setSubmittedCode(null);
              }}
              className={`flex items-start gap-3 rounded-xl border p-3 text-left transition-all ${
                conciergeOption === 'sample_box'
                  ? 'border-cedar-amber-bright bg-cedar-amber/20 text-timber-cream'
                  : 'border-timber-cream/12 bg-taiga-twilight/50 text-frost-mist hover:text-timber-cream'
              }`}
            >
              <Package
                strokeWidth={1.5}
                className="mt-0.5 h-5 w-5 shrink-0 text-cedar-amber-bright"
              />
              <div>
                <div className="text-xs font-medium leading-snug text-timber-cream">
                  Заказать Sample-Box с живыми образцами сибирского кедра и CLT-TERMO курьером
                </div>
                <p className="mt-1 text-[11px] text-frost-mist">
                  Тактильный бокс: ароматный спил кедра, срез утеплителя GUTEX и выкрасы масла «{facadeSpec.labelRu}».
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                playDraftingTickSound();
                setConciergeOption('site_visit');
                setSubmittedCode(null);
              }}
              className={`flex items-start gap-3 rounded-xl border p-3 text-left transition-all ${
                conciergeOption === 'site_visit'
                  ? 'border-cedar-amber-bright bg-cedar-amber/20 text-timber-cream'
                  : 'border-timber-cream/12 bg-taiga-twilight/50 text-frost-mist hover:text-timber-cream'
              }`}
            >
              <CalendarCheck2
                strokeWidth={1.5}
                className="mt-0.5 h-5 w-5 shrink-0 text-cedar-amber-bright"
              />
              <div>
                <div className="text-xs font-medium leading-snug text-timber-cream">
                  Записаться на живой просмотр строящегося дома / экскурсию на завод Кедр
                </div>
                <p className="mt-1 text-[11px] text-frost-mist">
                  Индивидуальный выезд с главным инженером Искони на действующий объект или производство.
                </p>
              </div>
            </button>
          </div>

          {submittedCode ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-siberian-lichen/60 bg-siberian-lichen/20 p-3.5 text-xs">
              <div className="flex items-center gap-2.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-siberian-lichen/40 text-[#D0EAD3]">
                  <Check strokeWidth={1.8} className="h-4 w-4" />
                </span>
                <div>
                  <div className="font-medium text-timber-cream">
                    {conciergeOption === 'sample_box'
                      ? 'Заявка на доставку Sample-Box принята архитектором-куратором'
                      : 'Приглашение на индивидуальный просмотр забронировано'}
                  </div>
                  <div className="metric-mono mt-0.5 text-[11px] text-frost-mist">
                    Заявка № {submittedCode} · Паспорт {passportCode} прикреплён ({contactInput})
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSubmittedCode(null)}
                className="text-[11px] text-cedar-amber-bright underline underline-offset-2"
              >
                Изменить контакт
              </button>
            </div>
          ) : (
            <form
              onSubmit={handleConciergeSubmit}
              className="mt-4 flex flex-col gap-2 sm:flex-row"
            >
              <input
                type="text"
                required
                value={contactInput}
                onChange={(e) => setContactInput(e.target.value)}
                placeholder="Телефон или @telegram для связи"
                aria-label="Телефон или Telegram"
                className="flex-1 rounded-xl border border-timber-cream/16 bg-taiga-twilight/75 px-3.5 py-2.5 text-xs text-timber-cream placeholder:text-frost-mist/70 focus:border-cedar-amber-bright focus:outline-none"
              />
              <input
                type="text"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder={
                  conciergeOption === 'sample_box'
                    ? 'Город / удобный адрес доставки (опционально)'
                    : 'Удобный день недели (опционально)'
                }
                aria-label="Комментарий к заявке"
                className="flex-1 rounded-xl border border-timber-cream/16 bg-taiga-twilight/75 px-3.5 py-2.5 text-xs text-timber-cream placeholder:text-frost-mist/70 focus:border-cedar-amber-bright focus:outline-none"
              />
              <button
                type="submit"
                className="flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-cedar-amber-bright bg-cedar-amber px-5 py-2.5 text-xs font-semibold text-taiga-twilight transition-colors hover:bg-cedar-amber-bright"
              >
                <Send strokeWidth={1.6} className="h-3.5 w-3.5" />
                <span>
                  {conciergeOption === 'sample_box'
                    ? 'Заказать Sample-Box'
                    : 'Записаться на визит'}
                </span>
              </button>
            </form>
          )}
        </section>
      </motion.article>
    </motion.div>
  );
}
