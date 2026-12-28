import type { Bar } from '@coderline/alphatab/model/Bar';
import type { Beat } from '@coderline/alphatab/model/Beat';
import type { Font } from '@coderline/alphatab/model/Font';
import { GraceType } from '@coderline/alphatab/model/GraceType';
import { NotationElement } from '@coderline/alphatab/NotationSettings';
import { type ICanvas, TextAlign } from '@coderline/alphatab/platform/ICanvas';
import type { BarRendererBase } from '@coderline/alphatab/rendering/BarRendererBase';
import type { EffectBand } from '@coderline/alphatab/rendering/EffectBand';
import { EffectBarGlyphSizing } from '@coderline/alphatab/rendering/EffectBarGlyphSizing';
import { EffectInfo } from '@coderline/alphatab/rendering/EffectInfo';
import { EffectGlyph } from '@coderline/alphatab/rendering/glyphs/EffectGlyph';
import {
    getTabOnlySiblingBar,
    isTabOnlyRendering,
    isTabOnlyRepresentativeStaff
} from '@coderline/alphatab/rendering/glyphs/TabOnlyOverlayGlyph';
import { TextGlyph } from '@coderline/alphatab/rendering/glyphs/TextGlyph';
import { TAB_ONLY_WORDS_BOTTOM, TAB_ONLY_WORDS_TOP } from '@coderline/alphatab/rendering/glyphs/TabOnlyWordsCatalog';
import type { Settings } from '@coderline/alphatab/Settings';

/**
 * BandPlayer patch: TAB 전용 보기 모드에서 `<words>`(beat.text) 를 주법/가사로 분리하고
 * 가사를 리듬 최하단 아래에 배치한다(Default 모드 0% 회귀 — 모든 경로가 TAB 전용 렌더러 +
 * 대표 TAB 보표 조건에서만 동작).
 *
 *  분류 우선순위(v2 스펙):
 *   1) 명확한 주법 약어·연주 지시·<words> 표기 코드/구간 지시(카탈로그 TOP) → Top (코드 아래, TAB 바로 위)
 *   2) 132곡 전수 스캔으로 가사로 확인된 문자열(카탈로그 BOTTOM) → Bottom (리듬 최하단 아래)
 *   3) 카탈로그에 없는 신규 문자열 → 기존 Top 유지(안전 기본값)
 *  멀티라인 `beat.text`(예: "H\n사랑해") 는 원본 beat.text 를 수정하지 않고 렌더 단계에서
 *  줄 단위로 분리한다.
 */

export interface TabOnlyWordsSplit {
    top: string[];
    bottom: string[];
}

export function splitTabOnlyWords(text: string | null | undefined): TabOnlyWordsSplit {
    const top: string[] = [];
    const bottom: string[] = [];
    if (!text) {
        return { top, bottom };
    }
    for (const raw of text.split('\n')) {
        const line = raw.trim();
        if (line.length === 0) {
            continue;
        }
        if (TAB_ONLY_WORDS_TOP.has(line)) {
            top.push(line);
        } else if (TAB_ONLY_WORDS_BOTTOM.has(line)) {
            bottom.push(line);
        } else {
            // 미분류 신규 문자열은 기존 동작(Top)을 유지한다.
            top.push(line);
        }
    }
    return { top, bottom };
}

export interface TabOnlyTextOverlayEvent {
    /** 마디 시작 기준 displayStart(틱) */
    time: number;
    glyph: EffectGlyph;
    /** true = anchor 를 글자 중심으로 정렬, false = 왼쪽 정렬(원본 TextEffectInfo 방식) */
    center: boolean;
}

function buildBarBeatPoints(renderer: BarRendererBase, startX: number, endX: number): { t: number; x: number }[] {
    const beatPoints: { t: number; x: number }[] = [];
    for (const v of renderer.bar.voices) {
        for (const b of v.beats) {
            if (b.graceType !== GraceType.None) {
                continue;
            }
            const c = renderer.getBeatContainer(b);
            if (!c) {
                continue;
            }
            beatPoints.push({ t: b.displayStart, x: startX + c.x + c.onTimeX });
        }
    }
    beatPoints.sort((a, b) => a.t - b.t || a.x - b.x);

    const curve: { t: number; x: number }[] = [];
    for (const p of beatPoints) {
        if (curve.length > 0 && Math.abs(curve[curve.length - 1].t - p.t) < 1e-6) {
            continue;
        }
        curve.push(p);
    }
    if (curve.length === 0 || curve[0].t > 1e-6) {
        curve.unshift({ t: 0, x: startX });
    }
    const barDuration = renderer.bar.masterBar.calculateDuration();
    if (curve[curve.length - 1].t < barDuration - 1e-6) {
        curve.push({ t: barDuration, x: endX });
    }
    return curve;
}

function timeToX(curve: { t: number; x: number }[], t: number): number {
    if (t <= curve[0].t) {
        return curve[0].x;
    }
    for (let i = 1; i < curve.length; i++) {
        if (t <= curve[i].t) {
            const a = curve[i - 1];
            const b = curve[i];
            const dt = b.t - a.t;
            if (dt <= 0) {
                return b.x;
            }
            return a.x + ((b.x - a.x) * (t - a.t)) / dt;
        }
    }
    return curve[curve.length - 1].x;
}

function alignTextOverlayEvents(renderer: BarRendererBase, glyph: TabOnlyTextOverlayGlyph): void {
    const startX = renderer.beatGlyphsStart;
    const endX = renderer.postBeatGlyphsStart;
    const curve = buildBarBeatPoints(renderer, startX, endX);
    for (const e of glyph.events) {
        const w = e.glyph.width;
        const anchor = timeToX(curve, e.time);
        let left: number;
        if (e.center) {
            left = anchor - w / 2;
        } else {
            left = anchor;
        }
        const maxX = Math.max(0, renderer.width - w);
        if (left < 0) {
            left = 0;
        }
        if (left > maxX) {
            left = maxX;
        }
        e.glyph.x = e.center ? left + w / 2 : left;
    }
    glyph.x = 0;
    glyph.y = 0;
}

/**
 * TAB 전용 `<words>` 상단(주법) 이벤트를 모은다. 원본 beat.text 는 수정하지 않고 줄 단위로 분류한다.
 */
export function collectTabOnlyWordsTopEvents(renderer: BarRendererBase, tabBar: Bar, stdBar: Bar | null): TabOnlyTextOverlayEvent[] {
    const events: TabOnlyTextOverlayEvent[] = [];
    const font = renderer.resources.elementFonts.get(NotationElement.EffectText)!;
    const seen = new Set<string>();
    const collect = (bar: Bar): void => {
        for (const v of bar.voices) {
            for (const b of v.beats) {
                if (!b.text) {
                    continue;
                }
                const parts = splitTabOnlyWords(b.text);
                if (parts.top.length === 0) {
                    continue;
                }
                const text = parts.top.join('\n');
                const key = `${b.displayStart}\u0001${text}`;
                if (seen.has(key)) {
                    continue;
                }
                seen.add(key);
                const g = new TextGlyph(0, 0, text, font, TextAlign.Left);
                g.beat = b;
                events.push({ time: b.displayStart, glyph: g, center: false });
            }
        }
    };
    collect(tabBar);
    if (stdBar) {
        collect(stdBar);
    }
    events.sort((a, b) => a.time - b.time);
    return events;
}

export function hasTabOnlyWordsTopEvents(tabBar: Bar, stdBar: Bar | null): boolean {
    for (const bar of stdBar ? [tabBar, stdBar] : [tabBar]) {
        for (const v of bar.voices) {
            for (const b of v.beats) {
                if (b.text && splitTabOnlyWords(b.text).top.length > 0) {
                    return true;
                }
            }
        }
    }
    return false;
}

/**
 * TAB 전용 하단 가사 이벤트(<lyric> + <words> 가사)를 모은다.
 * `<lyric>` 은 오선보 보표에 붙어 있으므로 같은 마디의 원본 오선보 Bar 에서 수집한다.
 */
export function collectTabOnlyBottomLyricEvents(
    renderer: BarRendererBase,
    tabBar: Bar,
    stdBar: Bar | null
): TabOnlyTextOverlayEvent[] {
    const events: TabOnlyTextOverlayEvent[] = [];
    const font = renderer.resources.elementFonts.get(NotationElement.EffectLyrics)!;
    const seen = new Set<string>();
    const push = (b: Beat, lines: string[], center: boolean): void => {
        const clean: string[] = [];
        for (const l of lines) {
            const t = l !== undefined && l !== null ? l.trim() : '';
            if (t.length > 0) {
                clean.push(t);
            }
        }
        if (clean.length === 0) {
            return;
        }
        const text = clean.join('\n');
        const key = `${b.displayStart}\u0001${text}`;
        if (seen.has(key)) {
            return;
        }
        seen.add(key);
        const g = new TabOnlyLyricsLinesGlyph(0, 0, clean, font, center ? TextAlign.Center : TextAlign.Left);
        g.beat = b;
        events.push({ time: b.displayStart, glyph: g, center });
    };
    const collect = (bar: Bar): void => {
        for (const v of bar.voices) {
            for (const b of v.beats) {
                if (b.lyrics && b.lyrics.length > 0) {
                    push(b, b.lyrics, true);
                }
                if (b.text) {
                    const parts = splitTabOnlyWords(b.text);
                    if (parts.bottom.length > 0) {
                        push(b, parts.bottom, false);
                    }
                }
            }
        }
    };
    if (stdBar) {
        collect(stdBar);
    }
    collect(tabBar);
    events.sort((a, b) => a.time - b.time);
    return events;
}

export function hasTabOnlyBottomLyricEvents(tabBar: Bar, stdBar: Bar | null): boolean {
    for (const bar of stdBar ? [tabBar, stdBar] : [tabBar]) {
        for (const v of bar.voices) {
            for (const b of v.beats) {
                if (b.lyrics && b.lyrics.length > 0) {
                    return true;
                }
                if (b.text && splitTabOnlyWords(b.text).bottom.length > 0) {
                    return true;
                }
            }
        }
    }
    return false;
}

/**
 * 하단 가사 한 줄 묶음 글리프. 줄 높이를 폰트 기준 고정값으로 계산해
 * 같은 시스템 안에서 가사 첫 행 기준선이 beat 마다 출렁이지 않게 한다.
 */
export class TabOnlyLyricsLinesGlyph extends EffectGlyph {
    private readonly _lines: string[];
    private _linePositions: number[] = [];
    public font: Font;
    public textAlign: TextAlign;

    public constructor(x: number, y: number, lines: string[], font: Font, textAlign: TextAlign) {
        super(x, y);
        this._lines = lines;
        this.font = font;
        this.textAlign = textAlign;
    }

    public override doLayout(): void {
        super.doLayout();
        const canvas = this.renderer.scoreRenderer.canvas!;
        canvas.font = this.font;
        const lineSpacing = this.renderer.settings.display.lyricLinesPaddingBetween;
        // 줄 텍스트별 measureText 높이는 한글/영문/기호에 따라 달라진다(기준선 출렁임 원인).
        // 폰트 기준 고정 줄 높이를 사용한다.
        const probe = canvas.measureText('M');
        const lineHeight = probe.height > 0 ? probe.height : this.font.size;
        let y = 0;
        let w = 0;
        this._linePositions = [];
        for (const line of this._lines) {
            this._linePositions.push(y);
            const size = canvas.measureText(line);
            if (size.width > w) {
                w = size.width;
            }
            y += lineHeight + lineSpacing;
        }
        y -= lineSpacing;
        this.height = y;
        this.width = w;
    }

    public override paint(cx: number, cy: number, canvas: ICanvas): void {
        canvas.font = this.font;
        const old = canvas.textAlign;
        canvas.textAlign = this.textAlign;
        for (let i = 0; i < this._lines.length; i++) {
            canvas.fillText(this._lines[i], cx + this.x, cy + this.y + this._linePositions[i]);
        }
        canvas.textAlign = old;
    }
}

/**
 * 한 마디의 `<words>` 상단(주법) 이벤트를 담는 합성 글리프(코드 아래 행).
 */
export class TabOnlyTextOverlayGlyph extends EffectGlyph {
    public events: TabOnlyTextOverlayEvent[] = [];

    public constructor(x: number, y: number) {
        super(x, y);
    }

    public override doLayout(): void {
        let h = 0;
        let w = 0;
        for (const e of this.events) {
            e.glyph.renderer = this.renderer;
            e.glyph.doLayout();
            if (e.glyph.height > h) {
                h = e.glyph.height;
            }
            if (e.glyph.width > w) {
                w = e.glyph.width;
            }
        }
        this.height = h;
        this.width = w;
    }

    public alignToRenderer(renderer: BarRendererBase): void {
        alignTextOverlayEvents(renderer, this);
    }

    public override paint(cx: number, cy: number, canvas: ICanvas): void {
        for (const e of this.events) {
            e.glyph.paint(cx + this.x, cy + this.y, canvas);
        }
    }
}

/**
 * 한 마디의 하단 가사 이벤트를 담는 합성 글리프.
 * 리듬/빔/튜플릿 등 콘텐츠 최하단 아래 GAP_TOP 만큼 여백을 둔 뒤 가사를 그린다.
 */
export class TabOnlyBottomLyricsGlyph extends EffectGlyph {
    /** 리듬 최하단 ↔ 가사 상단 여백(px, 레이아웃 단위). 실화면 최소 4px·목표 6px 보장. */
    public static readonly GAP_TOP = 6;

    public events: TabOnlyTextOverlayEvent[] = [];

    public constructor(x: number, y: number) {
        super(x, y);
    }

    public override doLayout(): void {
        let h = 0;
        let w = 0;
        for (const e of this.events) {
            e.glyph.renderer = this.renderer;
            e.glyph.doLayout();
            if (e.glyph.height > h) {
                h = e.glyph.height;
            }
            if (e.glyph.width > w) {
                w = e.glyph.width;
            }
        }
        this.height = h > 0 ? h + TabOnlyBottomLyricsGlyph.GAP_TOP : 0;
        this.width = w;
    }

    public alignToRenderer(renderer: BarRendererBase): void {
        alignTextOverlayEvents(renderer, this);
    }

    public override paint(cx: number, cy: number, canvas: ICanvas): void {
        const gy = cy + this.y + TabOnlyBottomLyricsGlyph.GAP_TOP;
        for (const e of this.events) {
            e.glyph.paint(cx + this.x, gy, canvas);
        }
    }
}

/**
 * TAB 전용 `<words>` 주법(상단) EffectInfo. Default 모드에서는 절대 생성되지 않는다.
 */
export class TabOnlyWordsTopEffectInfo extends EffectInfo {
    public get notationElement(): NotationElement {
        return NotationElement.EffectText;
    }

    public get hideOnMultiTrack(): boolean {
        return false;
    }

    public get canShareBand(): boolean {
        return false;
    }

    public get sizingMode(): EffectBarGlyphSizing {
        return EffectBarGlyphSizing.SingleOnBeat;
    }

    public shouldCreateGlyph(_settings: Settings, beat: Beat, renderer?: BarRendererBase): boolean {
        if (!renderer || !isTabOnlyRendering(renderer)) {
            return false;
        }
        if (beat.voice.index !== 0 || beat.index !== 0) {
            return false;
        }
        const bar = beat.voice.bar;
        if (!isTabOnlyRepresentativeStaff(bar.staff)) {
            return false;
        }
        return hasTabOnlyWordsTopEvents(bar, getTabOnlySiblingBar(bar));
    }

    public createNewGlyph(renderer: BarRendererBase, beat: Beat): EffectGlyph {
        const overlay = new TabOnlyTextOverlayGlyph(0, 0);
        overlay.events = collectTabOnlyWordsTopEvents(renderer, beat.voice.bar, getTabOnlySiblingBar(beat.voice.bar));
        return overlay;
    }

    public canExpand(_from: Beat, _to: Beat): boolean {
        return false;
    }

    public override onAlignGlyphs(band: EffectBand): void {
        for (const g of band.iterateAllGlyphs()) {
            if (g instanceof TabOnlyTextOverlayGlyph) {
                g.alignToRenderer(band.renderer);
            }
        }
    }
}

/**
 * TAB 전용 하단 가사 EffectInfo (<lyric> + <words> 가사). Default 모드에서는 절대 생성되지 않는다.
 */
export class TabOnlyBottomLyricsEffectInfo extends EffectInfo {
    public get notationElement(): NotationElement {
        return NotationElement.EffectLyrics;
    }

    public get hideOnMultiTrack(): boolean {
        return false;
    }

    public get canShareBand(): boolean {
        return false;
    }

    public get sizingMode(): EffectBarGlyphSizing {
        return EffectBarGlyphSizing.SingleOnBeat;
    }

    public shouldCreateGlyph(_settings: Settings, beat: Beat, renderer?: BarRendererBase): boolean {
        if (!renderer || !isTabOnlyRendering(renderer)) {
            return false;
        }
        if (beat.voice.index !== 0 || beat.index !== 0) {
            return false;
        }
        const bar = beat.voice.bar;
        if (!isTabOnlyRepresentativeStaff(bar.staff)) {
            return false;
        }
        return hasTabOnlyBottomLyricEvents(bar, getTabOnlySiblingBar(bar));
    }

    public createNewGlyph(renderer: BarRendererBase, beat: Beat): EffectGlyph {
        const overlay = new TabOnlyBottomLyricsGlyph(0, 0);
        overlay.events = collectTabOnlyBottomLyricEvents(renderer, beat.voice.bar, getTabOnlySiblingBar(beat.voice.bar));
        return overlay;
    }

    public canExpand(_from: Beat, _to: Beat): boolean {
        return false;
    }

    public override onAlignGlyphs(band: EffectBand): void {
        for (const g of band.iterateAllGlyphs()) {
            if (g instanceof TabOnlyBottomLyricsGlyph) {
                g.alignToRenderer(band.renderer);
            }
        }
    }
}
