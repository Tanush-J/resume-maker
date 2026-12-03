import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

import { flattenLayoutBlocks, paginateLayout, serializeLayoutPlan, type LayoutBlock, type LayoutRegion, type PageDefinition, type PaginatedPage, type SerializedLayoutPlan } from './layout';
import type { ResumeDesignOverrides } from './resumeModel';
import { diagnosticsRoot, logFontDiagnostics, logIconDiagnostics, logLayoutDiagnostics } from './layoutDiagnostics';

export interface ResumePageProps {
  page: PageDefinition;
  children: ReactNode;
}

export const ResumePage = ({ page, children }: ResumePageProps) => {
  const style: CSSProperties = {
    width: `${page.width}px`,
    minHeight: `${page.height}px`,
    padding: `${page.padding.top}px ${page.padding.right}px ${page.padding.bottom}px ${page.padding.left}px`,
    boxSizing: 'border-box',
  };

  return <div className="resumePage" style={style}>{children}</div>;
};

export const ResumeRegion = ({ id, children }: { id: string; children: ReactNode }) => (
  <div className="resumeRegion" data-region-id={id}>{children}</div>
);

const collectContinuationBlocks = (blocks: LayoutBlock<ReactNode>[]): LayoutBlock<ReactNode>[] =>
  blocks.flatMap((block) => [
    ...(block.continuationMetadata ? [block] : []),
    ...collectContinuationBlocks(block.children ?? block.parts ?? []),
  ]);

interface MeasuredResumePagesProps {
  page: PageDefinition;
  regions: LayoutRegion<ReactNode>[];
  renderPage: (page: PaginatedPage<ReactNode>) => ReactNode;
  onLayoutPlanChange?: (plan: SerializedLayoutPlan) => void;
  planMetadata?: Pick<SerializedLayoutPlan, 'templateId' | 'templateVersion'>;
  designOverrides?: ResumeDesignOverrides;
}

export const MeasuredResumePages = ({ page, regions, renderPage, onLayoutPlanChange, planMetadata, designOverrides }: MeasuredResumePagesProps) => {
  const measureRef = useRef<HTMLDivElement | null>(null);
  const measuredSignatureRef = useRef('');
  const [measuredHeights, setMeasuredHeights] = useState<Record<string, number>>({});
  const [measuredGeometry, setMeasuredGeometry] = useState<Record<string, { top: number; bottom: number; height: number; flowBefore: number }>>({});
  const [measuredHeaderHeight, setMeasuredHeaderHeight] = useState(0);
  const [fontsReady, setFontsReady] = useState(false);

  // Font-loading barrier (plan §11): the layout engine measures DOM height and
  // uses it for pagination. If fallback fonts (Arial) are active while Inter /
  // Font Awesome still load, line wrapping and icon box metrics differ, which
  // silently changes pagination vs. the PDF. Never measure while fonts are
  // still loading. `document.fonts.ready` resolves when ALL pending @font-face
  // loads settle, so once it fires we know Inter and FA are active (they are
  // local assets loaded from index.html, so they are already requested before
  // this component mounts).
  useLayoutEffect(() => {
    if (fontsReady) return;
    let cancelled = false;
    let ready: Promise<unknown> = Promise.resolve();
    if (typeof document !== 'undefined' && 'fonts' in document) {
      ready = document.fonts.ready.then(() => {
        // Extra safety: also verify the two families the resume depends on
        // before declaring readiness (document.fonts.ready can resolve even
        // when a specific face failed).
        return Promise.all([
          document.fonts.load('16px Inter').catch(() => undefined),
          document.fonts.load('16px "Font Awesome 6 Free"').catch(() => undefined),
          document.fonts.load('16px "Font Awesome 6 Brands"').catch(() => undefined),
        ]).then(() => undefined);
      });
    }
    ready.then(() => {
      if (!cancelled) setFontsReady(true);
    });
    return () => { cancelled = true; };
  }, [fontsReady]);

  useLayoutEffect(() => {
    if (!fontsReady) return;
    const measureElement = measureRef.current;
    if (!measureElement) return;

    const measureRegionBounds = (regionId: string) => {
      const regionEl = measureElement.querySelector<HTMLElement>(`[data-region-id="${regionId}"]`);
      const regionRect = regionEl?.getBoundingClientRect();
      return {
        top: regionRect ? regionRect.top : 0,
        bottom: regionRect ? regionRect.bottom : 0,
      };
    };
    const regionBoundsById = new Map(regions.map((region) => [region.id, measureRegionBounds(region.id)]));

    // Measure the header block (always rendered on page 0, outside regions)
    const headerEl = measureElement.querySelector<HTMLElement>('[data-layout-block="header"]');
    const headerRect = headerEl?.getBoundingClientRect();
    const hHeight = headerEl && headerRect
      ? Math.ceil(Math.max(
        headerRect.height,
        ...Array.from(regionBoundsById.values(), ({ top }) => top - headerRect.top),
      ))
      : 0;

    const nextEntries = regions.flatMap((region) => {
      const regionBounds = regionBoundsById.get(region.id) ?? { top: 0, bottom: 0 };
      let previousBottom = regionBounds.top;
      const blockEntries = flattenLayoutBlocks(region.blocks).flatMap((block) => {
        const blockEl = measureElement.querySelector<HTMLElement>(`[data-layout-block="${block.id}"]`);
        const rect = blockEl?.getBoundingClientRect();
        const nextHeight = blockEl && rect ? Math.ceil(rect.height) : measuredHeights[`${region.id}:${block.id}`] ?? block.height ?? 0;
        const top = blockEl && rect ? rect.top : regionBounds.top + (block.top ?? 0);
        const actualBottom = blockEl && rect ? rect.bottom : top + nextHeight;
        const flowBefore = Math.ceil(Math.max(0, top - previousBottom));
        previousBottom = Math.max(previousBottom, actualBottom);

        return [
          [`${region.id}:${block.id}`, {
            top: top - regionBounds.top,
            bottom: top - regionBounds.top + nextHeight,
            height: nextHeight,
            flowBefore,
          }] as const,
        ];
      });

      const continuationEntries = collectContinuationBlocks(region.blocks).map((block) => {
        const continuationId = `${block.id}-continuation`;
        const continuationEl = measureElement.querySelector<HTMLElement>(`[data-layout-block="${continuationId}"]`);
        const continuationRect = continuationEl?.getBoundingClientRect();
        const height = continuationEl && continuationRect
          ? Math.ceil(continuationRect.height)
          : measuredHeights[`${region.id}:${continuationId}`] ?? block.height ?? 0;
        return [`${region.id}:${continuationId}`, {
          top: 0,
          bottom: height,
          height,
          flowBefore: 0,
        }] as const;
      });

      return [...blockEntries, ...continuationEntries];
    });

    const nextHeights: Record<string, number> = Object.fromEntries(nextEntries.map(([key, metrics]) => [key, metrics.height])) as Record<string, number>;
    const nextGeometry: Record<string, { top: number; bottom: number; height: number; flowBefore: number }> = Object.fromEntries(nextEntries.map(([key, metrics]) => [key, {
      top: metrics.top,
      bottom: metrics.bottom,
      height: metrics.height,
      flowBefore: metrics.flowBefore,
    }])) as Record<string, { top: number; bottom: number; height: number; flowBefore: number }>;
    const measuredSignature = `${hHeight}|` + Object.entries(nextHeights)
      .map(([key, height]) => `${key}:${height}:${nextGeometry[key]?.top ?? 0}:${nextGeometry[key]?.bottom ?? 0}:${nextGeometry[key]?.flowBefore ?? 0}`)
      .join('|');

    if (measuredSignature !== measuredSignatureRef.current) {
      measuredSignatureRef.current = measuredSignature;
      setMeasuredHeaderHeight(hHeight);
      setMeasuredHeights(nextHeights);
      setMeasuredGeometry(nextGeometry);
    }
  }, [regions, fontsReady, measuredHeights]);

  const applyMeasuredHeights = (block: LayoutBlock<ReactNode>, regionId: string): LayoutBlock<ReactNode> => {
    const geometry = measuredGeometry[`${regionId}:${block.id}`];
    const metrics = geometry ?? {
      top: block.top ?? 0,
      bottom: block.bottom ?? (block.top ?? 0) + (block.height ?? 0),
      height: block.height ?? measuredHeights[`${regionId}:${block.id}`] ?? 0,
      flowBefore: 0,
    };
    const flowBefore = block.flowBefore ?? metrics.flowBefore;

    return {
      ...block,
      height: metrics.height ?? block.height,
      top: block.top ?? metrics.top,
      bottom: block.bottom ?? metrics.bottom,
      flowBefore,
      children: block.children?.map((child) => applyMeasuredHeights(child, regionId)),
      parts: block.parts?.map((part) => applyMeasuredHeights(part, regionId)),
    };
  };

  const measuredRegions = regions.map((region) => ({
    ...region,
    blocks: region.blocks.map((block) => applyMeasuredHeights(block, region.id)),
  }));
  const layoutPages = paginateLayout({ page, headerHeight: measuredHeaderHeight, regions: measuredRegions }, measuredHeights);

  const lastPlanSignatureRef = useRef('');

  useLayoutEffect(() => {
    if (!onLayoutPlanChange) return;
    const plan = serializeLayoutPlan({ page, regions: measuredRegions }, layoutPages, planMetadata);
    const planSignature = JSON.stringify(plan);
    if (planSignature !== lastPlanSignatureRef.current) {
      lastPlanSignatureRef.current = planSignature;
      onLayoutPlanChange(plan);
    }
  }, [layoutPages, page, measuredHeights, measuredRegions, onLayoutPlanChange, planMetadata]);

  // ── TEMPORARY parity diagnostics (plan Phase 5; remove when solved) ────────
  useLayoutEffect(() => {
    if (!fontsReady || Object.keys(measuredHeights).length === 0) return;
    const rootEl = diagnosticsRoot();
    logFontDiagnostics(rootEl);
    logIconDiagnostics(rootEl);
    for (const region of regions) {
      logLayoutDiagnostics(page, measuredHeaderHeight, layoutPages, region.id);
    }
  }, [fontsReady, measuredHeights, measuredHeaderHeight, layoutPages, regions, page]);

  const designStyle = {
    ['--resume-page-padding-top' as string]: `${page.padding.top}px`,
    ['--resume-page-padding-horizontal' as string]: `${page.padding.left}px`,
    ['--resume-page-width' as string]: `${page.width}px`,
    ['--resume-page-height' as string]: `${page.height}px`,
    ['--resume-font-body' as string]: `'${designOverrides?.fontFamily ?? 'Inter'}', Arial, sans-serif`,
    ['--resume-font-size' as string]: `${designOverrides?.fontSize ?? 10}px`,
    ['--resume-line-height' as string]: String(designOverrides?.lineHeight ?? 1.2),
    ['--resume-space-section' as string]: `${designOverrides?.sectionSpacing ?? 14}px`,
    ['--resume-space-item' as string]: `${designOverrides?.itemSpacing ?? 8}px`,
    ['--resume-sidebar-width' as string]: `${designOverrides?.sidebarWidth ?? 40}%`,
    ['--resume-column-gap' as string]: `${designOverrides?.columnGap ?? 24}px`,
  } as CSSProperties;
  const continuationClassName = planMetadata?.templateId === 'professional'
    ? 'professionalTemplate resumeMeasureContinuation'
    : planMetadata?.templateId === 'classic'
      ? 'resumeBody resumeMeasureContinuation'
      : 'resumeMeasureContinuation';

  return (
    <>
      <div style={designStyle}>
        <div ref={measureRef} className="resumeMeasureLayer" aria-hidden="true">
          {renderPage({ index: 0, regions: regions.map((region) => ({ id: region.id, blocks: region.blocks, overflowedBlockIds: [] })) })}
          {regions.flatMap((region) => collectContinuationBlocks(region.blocks)
            .map((block) => {
              const continuationId = `${block.id}-continuation`;
              return (
                <div
                  key={`${region.id}:${continuationId}`}
                  className={continuationClassName}
                  data-layout-block={continuationId}
                  style={{
                    ...designStyle,
                    position: 'absolute',
                    visibility: 'hidden',
                    pointerEvents: 'none',
                    left: '-9999px',
                    width: `${page.width - page.padding.left - page.padding.right}px`,
                  }}
                >
                  {block.continuation}
                </div>
              );
            }))}
        </div>
        <div className="resumeDocument">
          {layoutPages.map((layoutPage) => (
            <div className="resumeRenderedPage" key={layoutPage.index}>
              <div className="resumePageLabel" aria-hidden="true">Page {layoutPage.index + 1} of {layoutPages.length}</div>
              {renderPage(layoutPage)}
            </div>
          ))}
        </div>
      </div>
    </>
  );
};

