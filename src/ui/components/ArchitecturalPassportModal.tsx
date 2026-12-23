import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { X } from 'lucide-react';
import { motion } from 'motion/react';
import type { MilestoneStageIndex } from '@/contracts';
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

const ROMAN_STAGE: Readonly<Record<MilestoneStageIndex, string>> = {
  1: 'I',
  2: 'II',
  3: 'III',
  4: 'IV',
};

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
    setTimeout(() => setCopiedLink(false), 2600);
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
      transition={{ duration: 0.2 }}
      onClick={() => setPassportModalOpen(false)}
      className="pointer-events-auto fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[#0E1115]/82 p-3 backdrop-blur-md sm:p-6 print:static print:block print:h-auto print:overflow-visible print:bg-white print:p-0"
    >
      <motion.article
        role="dialog"
        aria-modal="true"
        aria-label="Архитектурный паспорт проекта Кедр × Искони"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 10 }}
        transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
        onClick={(e) => e.stopPropagation()}
        className="arch-sheet my-auto w-full max-w-[940px] p-4 sm:p-8 print:max-w-none print:border-0 print:p-0"
      >
        {/* Screen Action Bar (Hidden in Print) */}
        <div
          data-print="hide"
          className="no-print mb-5 flex flex-col gap-3 border-b border-white/[0.08] pb-4 sm:mb-6 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-center justify-between gap-3 text-[12px]">
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
              <span className="metric-mono whitespace-nowrap font-medium text-[#EFECE6]">
                № {passportCode}
              </span>
              <span className="text-[#8C939B]">Формат A4 · готов к печати в PDF</span>
            </div>

            <button
              type="button"
              onClick={() => setPassportModalOpen(false)}
              aria-label="Закрыть паспорт"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-white/10 text-[#8C939B] transition-colors hover:border-white/25 hover:text-[#EFECE6] sm:hidden"
            >
              <X strokeWidth={1.5} className="h-4 w-4" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyUrl}
              className="flex-1 whitespace-nowrap rounded-md border border-white/12 bg-white/[0.04] px-3 py-2 text-[12px] text-[#EFECE6] transition-colors hover:bg-white/[0.09] sm:flex-initial"
            >
              {copiedLink ? 'Ссылка скопирована' : 'Поделиться ссылкой'}
            </button>

            <button
              type="button"
              onClick={handlePrintPdf}
              className="btn-primary-bronze flex-1 whitespace-nowrap px-3.5 py-2 text-[12px] sm:flex-initial sm:px-4"
            >
              Скачать / Печать PDF
            </button>

            <button
              type="button"
              onClick={() => setPassportModalOpen(false)}
              aria-label="Закрыть паспорт"
              className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-md border border-white/10 text-[#8C939B] transition-colors hover:border-white/25 hover:text-[#EFECE6] sm:flex"
            >
              <X strokeWidth={1.5} className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Printable Masthead */}
        <header className="print-avoid-break flex flex-col justify-between gap-3 border-b border-white/[0.1] pb-4 sm:flex-row sm:items-end sm:gap-4 sm:pb-5 print:border-[#D4CFC6]">
          <div>
            <p className="section-label">Архитектурный паспорт проекта</p>
            <h1 className="display-title mt-1.5 text-[28px] sm:text-[36px]">
              {blueprint.nameRu}
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-[#8C939B] sm:text-[12.5px]">
              <span className="whitespace-nowrap">{blueprint.specs.totalAreaM2}&nbsp;м²</span>
              <span>·</span>
              <span className="whitespace-nowrap">{blueprint.specs.dimensionsLabelRu}</span>
              <span>·</span>
              <span className="whitespace-nowrap">
                {blueprint.specs.floors}&nbsp;{blueprint.specs.floors === 1 ? 'этаж' : 'этажа'}
              </span>
              <span>·</span>
              <span className="whitespace-nowrap">{blueprint.specs.bedrooms}&nbsp;спальни</span>
              <span>·</span>
              <span className="whitespace-nowrap">{blueprint.specs.bathrooms}&nbsp;с/у</span>
            </p>
          </div>

          <div className="text-left text-[12px] sm:text-right">
            <div className="font-serif text-[15px] font-medium tracking-[0.12em]">
              КЕДР × ИСКОНИ
            </div>
            <div className="metric-mono mt-0.5 text-[11px] text-[#8C939B]">
              Шифр {passportCode} · с 1995
            </div>
          </div>
        </header>

        {/* Section 1: 3D Snapshot + Hairline Financial Ledger */}
        <section className="print-avoid-break mt-6 grid gap-5 md:grid-cols-12">
          <div className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#13171C] md:col-span-7 print:border-[#D4CFC6] print:bg-[#FAF8F5]">
            {capturedSnapshotDataUrl ? (
              <img
                src={capturedSnapshotDataUrl}
                alt={`3D-визуализация проекта ${blueprint.nameRu}`}
                className="h-full max-h-[296px] w-full object-cover"
              />
            ) : (
              <div className="flex h-[240px] flex-col items-center justify-center p-6 text-center">
                <svg
                  viewBox="0 0 120 72"
                  className="h-14 w-24 text-[#C4935F]"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M12 42 L60 12 L108 42 M22 36 V62 H98 V36 M48 62 V44 H72 V62"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                  />
                </svg>
                <p className="mt-2 font-serif text-[18px]">Проект «{blueprint.nameRu}»</p>
                <p className="metric-mono mt-0.5 text-[11px] text-[#8C939B]">
                  {SEASON_LABELS_RU[season]} · {formatSunTimeRu(sunHour)} · Север{' '}
                  {Math.round(compassAzimuthDeg)}° ({cardinal.shortRu})
                </p>
              </div>
            )}
          </div>

          <div className="flex flex-col justify-between md:col-span-5">
            <div>
              <p className="section-label">Сводная смета проекта</p>
              <div className="mt-2.5 divide-y divide-white/[0.08] border-y border-white/[0.08] text-[12.5px] print:divide-[#E4E0D8] print:border-[#D4CFC6]">
                <div className="py-2.5">
                  <div className="text-[11.5px] text-[#8C939B]">Тёплый контур (этапы I–III)</div>
                  <div className="metric-mono mt-0.5 text-[22px] font-medium">
                    {formatRub(pricing.totalWarmContourRub)}
                  </div>
                  <div className="metric-mono text-[11px] text-[#8C939B]">
                    {formatRub(pricing.pricePerM2Rub)} / м²
                  </div>
                </div>

                <div className="flex items-baseline justify-between py-2.5">
                  <span className="text-[#8C939B]">Инженерия и отделка под ключ</span>
                  <span className="metric-mono font-medium">
                    {formatRub(pricing.totalTurnkeyRub)}
                  </span>
                </div>

                <div className="flex items-baseline justify-between py-2.5">
                  <span className="text-[#8C939B]">Платёж по ипотеке 6%</span>
                  <span className="metric-mono">
                    от {formatRub(pricing.monthlyMortgageEstimateRub)}/мес
                  </span>
                </div>
              </div>
            </div>

            <dl className="mt-4 divide-y divide-white/[0.06] border-b border-white/[0.08] text-[12px] print:divide-[#E4E0D8] print:border-[#D4CFC6]">
              <div className="flex items-baseline justify-between py-1.5">
                <dt className="text-[#8C939B]">Тёплый контур</dt>
                <dd className="metric-mono">
                  {formatDecimalRu(blueprint.specs.warmAreaM2 ?? blueprint.specs.totalAreaM2, 1)} м²
                </dd>
              </div>
              <div className="flex items-baseline justify-between py-1.5">
                <dt className="text-[#8C939B]">Террасы и крыльца</dt>
                <dd className="metric-mono">
                  {formatDecimalRu(
                    blueprint.specs.terraceAndPorchAreaM2 ?? pricing.bom.terraceAreaM2,
                    1,
                  )}{' '}
                  м²
                </dd>
              </div>
              <div className="flex items-baseline justify-between py-1.5">
                <dt className="text-[#8C939B]">Сцена и инсоляция</dt>
                <dd className="metric-mono">
                  {SEASON_LABELS_RU[season]} · {formatSunTimeRu(sunHour)} · {cardinal.shortRu}
                </dd>
              </div>
            </dl>
          </div>
        </section>

        {/* Section 2: 2D Vector Architectural Floorplans */}
        <section className="print-avoid-break mt-7">
          <div className="mb-2.5 flex items-baseline justify-between">
            <p className="section-label">Поэтажные планы и экспликация</p>
            <span className="metric-mono text-[11.5px] text-[#8C939B]">
              габарит {formatDecimalRu(blueprint.specs.overallWidthM, 2)} ×{' '}
              {formatDecimalRu(blueprint.specs.overallDepthM, 2)} м
            </span>
          </div>
          <BlueprintSvgPlan blueprint={blueprint} theme="paper" />
        </section>

        {/* Section 3: Wall System & Material BOM Tables */}
        <section className="print-avoid-break mt-7 grid gap-6 md:grid-cols-2">
          <div>
            <div className="flex items-baseline justify-between">
              <p className="section-label">Конструкция стен</p>
              <span className="metric-mono text-[11.5px] text-[#8C939B]">
                R {formatDecimalRu(wallSpec.thermalResistanceR, 1)} м²·°C/Вт
              </span>
            </div>
            <h3 className="mt-1 font-serif text-[20px] font-medium">{wallSpec.labelRu}</h3>
            <p className="mt-0.5 text-[11.5px] text-[#8C939B]">
              {wallSpec.brandBadgeRu} · усадка {formatShrinkageRu(wallSpec.shrinkagePercent)} ·
              толщина {Math.round(wallSpec.thicknessM * 1000)} мм
            </p>

            <div className="mt-3 flex h-3.5 w-full overflow-hidden rounded-[3px] border border-black/25">
              {wallSpec.layerAnatomy.map((layer, idx) => (
                <div
                  key={`${layer.nameRu}-${idx}`}
                  style={{
                    backgroundColor: layer.colorHex,
                    flexGrow: layer.thicknessMm,
                  }}
                  title={`${layer.nameRu} (${layer.thicknessMm} мм)`}
                  className="border-r border-black/20 last:border-r-0"
                />
              ))}
            </div>

            <div className="mt-3 divide-y divide-white/[0.06] border-y border-white/[0.08] text-[12px] print:divide-[#E4E0D8] print:border-[#D4CFC6]">
              {wallSpec.layerAnatomy.map((layer, idx) => (
                <div key={idx} className="flex items-baseline justify-between gap-2 py-1.5">
                  <span className="truncate">
                    {idx + 1}. {layer.nameRu}
                  </span>
                  <span className="metric-mono shrink-0 text-[#8C939B]">
                    {layer.thicknessMm} мм
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div>
            <p className="section-label">Отделка и ведомость объёмов (BOM)</p>

            <div className="mt-2.5 divide-y divide-white/[0.06] border-y border-white/[0.08] text-[12px] print:divide-[#E4E0D8] print:border-[#D4CFC6]">
              <div className="flex items-center justify-between gap-3 py-2">
                <span className="text-[#8C939B]">Фасад</span>
                <span className="flex items-center gap-2">
                  <span
                    style={{ backgroundColor: facadeSpec.hex }}
                    className="h-3.5 w-3.5 rounded-full border border-white/20 print:border-black/25"
                  />
                  <span>{facadeSpec.labelRu}</span>
                </span>
              </div>

              <div className="flex items-center justify-between gap-3 py-2">
                <span className="text-[#8C939B]">{roofMatSpec.shortLabelRu}</span>
                <span className="flex items-center gap-2">
                  <span
                    style={{ backgroundColor: roofColorSpec.hex }}
                    className="h-3.5 w-3.5 rounded-full border border-white/20 print:border-black/25"
                  />
                  <span>
                    {roofColorSpec.labelRu} {roofColorSpec.ralCode ?? ''}
                  </span>
                </span>
              </div>

              <div className="flex items-center justify-between gap-3 py-2">
                <span className="text-[#8C939B]">Наличники и свесы</span>
                <span className="flex items-center gap-2">
                  <span
                    style={{ backgroundColor: trimSpec.hex }}
                    className="h-3.5 w-3.5 rounded-full border border-white/20 print:border-black/25"
                  />
                  <span>{trimSpec.labelRu}</span>
                </span>
              </div>

              <div className="flex items-center justify-between gap-3 py-2">
                <span className="text-[#8C939B]">Фундамент</span>
                <span>{foundationSpec.labelRu}</span>
              </div>
            </div>

            <dl className="metric-mono mt-3 grid grid-cols-2 gap-y-2.5 border-b border-white/[0.08] pb-3 text-[11.5px] sm:grid-cols-4 sm:gap-y-0 sm:divide-x sm:divide-white/[0.08] print:grid-cols-4 print:divide-x print:divide-[#E4E0D8] print:border-[#D4CFC6]">
              <div className="pr-2">
                <dt className="font-sans text-[10.5px] text-[#8C939B]">Древесина</dt>
                <dd className="mt-0.5 whitespace-nowrap font-medium">
                  {formatDecimalRu(pricing.bom.wallVolumeM3, 1)} м³
                </dd>
              </div>
              <div className="border-l border-white/[0.08] pl-3 sm:border-l-0 sm:px-2">
                <dt className="font-sans text-[10.5px] text-[#8C939B]">Кровля</dt>
                <dd className="mt-0.5 whitespace-nowrap font-medium">
                  {formatDecimalRu(pricing.bom.roofAreaM2, 1)} м²
                </dd>
              </div>
              <div className="pr-2 sm:px-2">
                <dt className="font-sans text-[10.5px] text-[#8C939B]">Остекление</dt>
                <dd className="mt-0.5 whitespace-nowrap font-medium">
                  {formatDecimalRu(pricing.bom.glazingAreaM2, 1)} м²
                </dd>
              </div>
              <div className="border-l border-white/[0.08] pl-3 sm:border-l-0 sm:pl-2">
                <dt className="font-sans text-[10.5px] text-[#8C939B]">Утепление</dt>
                <dd className="mt-0.5 whitespace-nowrap font-medium">
                  {formatDecimalRu(pricing.bom.insulationVolumeM3, 1)} м³
                </dd>
              </div>
            </dl>

            {plotFit && (
              <p className="mt-2.5 text-[11.5px] text-[#8C939B]">
                Участок {plotFit.areaSotkas} сот. ({plotFit.lotWidthM} × {plotFit.lotDepthM} м) ·{' '}
                {plotFit.fitsWithinSnipSetbacks ? 'СНиП соблюдён' : 'Требует СПОЗУ'} · свободно{' '}
                {Math.round(plotFit.remainingFreeAreaM2)} м²
              </p>
            )}
          </div>
        </section>

        {/* Section 4: 4-Stage Construction & Financing Ledger */}
        <section className="print-avoid-break mt-7">
          <p className="section-label">Этапы строительства и поэтапная оплата</p>
          <div className="mt-2.5 grid divide-y divide-white/[0.08] border-y border-white/[0.08] sm:grid-cols-4 sm:divide-x sm:divide-y-0 print:divide-[#E4E0D8] print:border-[#D4CFC6]">
            {pricing.milestones.map((m, idx) => (
              <div
                key={m.id}
                className={`flex flex-col justify-between py-3 ${
                  idx === 0
                    ? 'sm:pr-3.5'
                    : idx === 3
                      ? 'sm:pl-3.5'
                      : 'sm:px-3.5'
                }`}
              >
                <div>
                  <div className="metric-mono flex items-baseline justify-between text-[11px] text-[#8C939B]">
                    <span>{ROMAN_STAGE[m.stageIndex]}</span>
                    <span>
                      {m.sharePercent}% · {m.durationDays} дн.
                    </span>
                  </div>
                  <div className="mt-1 text-[12.5px] font-medium">{m.titleRu}</div>
                  {m.subtitleRu && (
                    <p className="mt-0.5 text-[11px] leading-snug text-[#8C939B]">
                      {m.subtitleRu}
                    </p>
                  )}
                </div>
                <div className="metric-mono mt-2.5 pt-2 text-[14px] font-medium">
                  {formatRub(m.amountRub)}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Section 5: Direct 3D Link */}
        <section className="print-avoid-break mt-6 border-y border-white/[0.08] py-3.5 print:border-[#D4CFC6]">
          <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <p className="section-label">Прямая ссылка на 3D-конфигурацию</p>
              <div className="metric-mono mt-1 truncate text-[11.5px] text-[#8C939B]">
                {shareUrl}
              </div>
            </div>
            <button
              type="button"
              data-print="hide"
              onClick={handleCopyUrl}
              className="no-print shrink-0 text-[12px] text-[#EFECE6] underline decoration-white/25 underline-offset-4 transition-colors hover:decoration-[#EFECE6]"
            >
              {copiedLink ? 'Скопировано' : 'Копировать ссылку'}
            </button>
          </div>
        </section>

        {/* Section 6: Architectural Studio Concierge (Hidden in Print) */}
        <section data-print="hide" className="no-print mt-6">
          <p className="section-label">Образцы материалов и встреча с архитектором</p>

          <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => {
                playDraftingTickSound();
                setConciergeOption('sample_box');
                setSubmittedCode(null);
              }}
              className={`relative rounded-md border p-3.5 text-left transition-colors ${
                conciergeOption === 'sample_box'
                  ? 'border-white/25 bg-white/[0.05]'
                  : 'border-white/[0.08] bg-white/[0.015] hover:border-white/15'
              }`}
            >
              <div className="text-[12.5px] font-medium text-[#EFECE6]">
                Коробка с образцами кедра, CLT и выкрасов
              </div>
              <p className="mt-1 text-[11.5px] text-[#8C939B]">
                Доставка спила стенового профиля, утеплителя GUTEX и выкраса «{facadeSpec.labelRu}».
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                playDraftingTickSound();
                setConciergeOption('site_visit');
                setSubmittedCode(null);
              }}
              className={`relative rounded-md border p-3.5 text-left transition-colors ${
                conciergeOption === 'site_visit'
                  ? 'border-white/25 bg-white/[0.05]'
                  : 'border-white/[0.08] bg-white/[0.015] hover:border-white/15'
              }`}
            >
              <div className="text-[12.5px] font-medium text-[#EFECE6]">
                Посещение строящегося дома или производства
              </div>
              <p className="mt-1 text-[11.5px] text-[#8C939B]">
                Индивидуальный выезд с главным инженером Искони на объект или завод Кедр.
              </p>
            </button>
          </div>

          {submittedCode ? (
            <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 border-l-2 border-[#C4935F] bg-white/[0.03] py-3 pl-4 pr-3 text-[12px]">
              <div>
                <div className="font-medium text-[#EFECE6]">
                  {conciergeOption === 'sample_box'
                    ? 'Заявка на доставку образцов передана архитектору'
                    : 'Запрос на визит передан главному инженеру'}
                </div>
                <div className="metric-mono mt-0.5 text-[11px] text-[#8C939B]">
                  № {submittedCode} · паспорт {passportCode} ({contactInput})
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSubmittedCode(null)}
                className="text-[11.5px] text-[#8C939B] underline underline-offset-4 hover:text-[#EFECE6]"
              >
                Изменить контакт
              </button>
            </div>
          ) : (
            <form
              onSubmit={handleConciergeSubmit}
              className="mt-3 flex flex-col gap-2 sm:flex-row"
            >
              <input
                type="text"
                required
                value={contactInput}
                onChange={(e) => setContactInput(e.target.value)}
                placeholder="Телефон или @telegram"
                aria-label="Телефон или Telegram"
                className="flex-1 rounded-md border border-white/12 bg-white/[0.03] px-3 py-2 text-[12.5px] text-[#EFECE6] placeholder:text-[#8C939B]/70 focus:border-white/35 focus:outline-none"
              />
              <input
                type="text"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder={
                  conciergeOption === 'sample_box'
                    ? 'Город или адрес доставки (необязательно)'
                    : 'Удобный день недели (необязательно)'
                }
                aria-label="Комментарий к заявке"
                className="flex-1 rounded-md border border-white/12 bg-white/[0.03] px-3 py-2 text-[12.5px] text-[#EFECE6] placeholder:text-[#8C939B]/70 focus:border-white/35 focus:outline-none"
              />
              <button
                type="submit"
                className="shrink-0 rounded-md border border-white/18 bg-white/[0.09] px-4 py-2 text-[12px] font-medium text-[#EFECE6] transition-colors hover:bg-white/[0.15]"
              >
                {conciergeOption === 'sample_box' ? 'Запросить образцы' : 'Согласовать визит'}
              </button>
            </form>
          )}
        </section>
      </motion.article>
    </motion.div>
  );
}
