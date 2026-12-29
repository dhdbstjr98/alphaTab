import type { Bar } from '@coderline/alphatab/model/Bar';
import type { Beat } from '@coderline/alphatab/model/Beat';
import type { Font } from '@coderline/alphatab/model/Font';
import { NotationElement } from '@coderline/alphatab/NotationSettings';
import { type ICanvas, TextAlign } from '@coderline/alphatab/platform/ICanvas';
import type { BarRendererBase } from '@coderline/alphatab/rendering/BarRendererBase';
import type { EffectBand } from '@coderline/alphatab/rendering/EffectBand';
import { EffectBarGlyphSizing } from '@coderline/alphatab/rendering/EffectBarGlyphSizing';
import { EffectInfo } from '@coderline/alphatab/rendering/EffectInfo';
import { EffectGlyph } from '@coderline/alphatab/rendering/glyphs/EffectGlyph';
import {
    buildBarBeatPoints,
    getTabOnlySiblingBar,
    isTabOnlyRendering,
    isTabOnlyRepresentativeStaff,
    timeToX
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
 *   3) 미등록 문자열의 지시 패턴(튜닝/rit./accel./rall./x3/(TAB)/(/G) → Top
 *   4) 미등록 문자열이 한글을 포함하거나 공백 포함 3어절 이상 문장 → Bottom(가사)
 *   5) 그 외 짧은 영문 약어/기호 → Top(안전 기본값)
 *  멀티라인 `beat.text`(예: "H\n사랑해") 는 원본 beat.text 를 수정하지 않고 렌더 단계에서
 *  줄 단위로 분리한다.
 */

export interface TabOnlyWordsSplit {
    top: string[];
    bottom: string[];
}

/** 미등록 신규 문자열용: 명확한 연주/튜닝/템포 지시 패턴 */
function isTabOnlyTopDirectivePattern(line: string): boolean {
    if (/(튜닝|tuning)/i.test(line)) {
        return true;
    }
    if (/(^|\s)(rit\.|accel\.|rall\.|rubato|trem\.|vib\.|a tempo|tempo free|let ring|slap|pop|finger|n\.c\.|p\.m\.|n\.h\.|a\.h\.|f\.o\.|d\.s\.|d\.c\.|fine|coda)(\s|$)/i.test(line)) {
        return true;
    }
    if (/^x\d+$/i.test(line)) {
        return true;
    }
    if (/^\([a-zA-Z\s]+\)$/.test(line)) {
        return true;
    }
    if (/^\/[A-G][#b]?$/.test(line)) {
        return true;
    }
    // 한글 연주 지시어(단독/괄호) — 가사로 오분류되지 않게 Top 유지
    if (/^(\(?\s*(드럼|기타|베이스|솔로|시작|낮은|높은|옥타브|뮤트|슬랩|핑거)\s*\)?)(\s|$)/.test(line)) {
        return true;
    }
    return false;
}

/**
 * 디버그 훅: 카탈로그에 없는(규칙으로 분류된) 신규 문자열을 브라우저에서만 수집한다.
 */
function recordTabOnlyUnclassified(line: string, cls: 'top' | 'bottom'): void {
    try {
        const g = typeof globalThis !== 'undefined' ? (globalThis as any) : null;
        if (!g || !g.window) {
            return;
        }
        const arr: string[] = g.window.__bpTabOnlyUnclassified || (g.window.__bpTabOnlyUnclassified = []);
        if (arr.length < 500) {
            arr.push(`${cls}\t${line}`);
        }
    } catch (e) {
        // noop
    }
}

/** 미등록 신규 문자열용: 가사(일반 문장) 판정 */
function isTabOnlyBottomLyricLike(line: string): boolean {
    if (/[가-힣]/.test(line)) {
        return true;
    }
    // 공백 포함 3어절 이상 = 일반 문장(영어 가사 등)
    const words = line.split(/\s+/).filter(w => w.length > 0);
    return words.length >= 3;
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
        } else if (isTabOnlyTopDirectivePattern(line)) {
            recordTabOnlyUnclassified(line, 'top');
            top.push(line);
        } else if (isTabOnlyBottomLyricLike(line)) {
            recordTabOnlyUnclassified(line, 'bottom');
            bottom.push(line);
        } else {
            // 짧은 영문 약어/기호는 안전하게 Top 유지
            recordTabOnlyUnclassified(line, 'top');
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
    /** align 단계에서 계산되는 행 오프셋(px). 같은 마디 이벤트가 겹치면 다음 행으로 내린다. */
    rowOffset?: number;
}

/** 같은 마디 내 인접 이벤트 사이 최소 수평 간격(px) */
const TAB_ONLY_MIN_EVENT_GAP = 6;
/** 행 간 세로 여백(px) */
const TAB_ONLY_ROW_GAP = 2;
/** 자동 줄바꿈 시 허용 최소 폭(px) */
const TAB_ONLY_MIN_WRAP_WIDTH = 56;

/**
 * 시스템 단위 가용 폭 한계(마디 로컬 좌표 px).
 *  - rightLimit: 현재 시스템 오른쪽 끝까지의 폭(마디 폭보다 넓을 수 있다)
 *  - nextEventBound: 뒤쪽 마디에서 처음 나오는 하단 가사 이벤트의 왼쪽 경계(없으면 undefined)
 */
interface TabOnlyTextAlignBounds {
    rightLimit?: number;
    nextEventBound?: number;
    /** true = 앞 마디에 가사가 있어 좌측 시프트 금지(앞 마디 가사가 이 마디 영역을 쓰고 있음) */
    noLeftShift?: boolean;
}

/**
 * 마디 안 이벤트들을 시간순 x 좌표로 배치한다.
 *  - wrapLyrics=true 이면 시스템 단위 가용 폭(다음 마디 첫 가사 시작 또는 시스템 끝)까지의 폭으로 긴 가사를 자동 줄바꿈.
 *  - 앞 이벤트의 우측 끝과 겹치면 여유가 있으면 오른쪽으로 밀고, 없으면 다음 행으로 내린다.
 */
function alignTextOverlayEvents(
    renderer: BarRendererBase,
    events: TabOnlyTextOverlayEvent[],
    wrapLyrics: boolean,
    bounds?: TabOnlyTextAlignBounds
): number {
    const startX = renderer.beatGlyphsStart;
    const endX = renderer.postBeatGlyphsStart;
    const curve = buildBarBeatPoints(renderer, startX, endX);
    const limitRight = Math.max(0, bounds && bounds.rightLimit !== undefined ? bounds.rightLimit : renderer.width);
    let systemRight = limitRight;
    if (bounds && bounds.nextEventBound !== undefined && bounds.nextEventBound < systemRight) {
        systemRight = Math.max(0, bounds.nextEventBound);
    }
    const n = events.length;

    let rowY = 0;
    let rowH = 0;
    let rowRight = Number.NEGATIVE_INFINITY;
    let totalH = 0;

    for (let i = 0; i < n; i++) {
        const e = events[i];
        const anchor = timeToX(curve, e.time);

        // 다음 이벤트 시작 X (같은 마디 안 수평 충돌/줄바꿈 상한)
        let boundRight = systemRight;
        if (i + 1 < n) {
            const nextAnchor = timeToX(curve, events[i + 1].time);
            if (nextAnchor > anchor + 1 && nextAnchor < boundRight) {
                boundRight = Math.min(boundRight, nextAnchor);
            }
        }

        // 왼쪽 여유: 같은 행의 앞 이벤트 우측 + GAP (첫 행은 마디 왼쪽 끝)
        const freeLeft = rowRight === Number.NEGATIVE_INFINITY ? 0 : rowRight + TAB_ONLY_MIN_EVENT_GAP;

        const allowLeftShift = !(bounds && bounds.noLeftShift);
        if (wrapLyrics && e.glyph instanceof TabOnlyLyricsLinesGlyph) {
            // 좌우 여유를 함께 써서 줄바꿈을 최소화한다(앞 가사·다음 가사와 겹치지 않는 구역 전체).
            //  단, 앞 마디에 가사가 있어 좌측 시프트가 금지된 마디는 anchor 오른쪽만 사용한다.
            const regionLeft = (e.center || allowLeftShift) ? freeLeft : anchor;
            const rawAllow = boundRight - regionLeft - TAB_ONLY_MIN_EVENT_GAP;
            // 남은 공간이 최소 폭보다 좁으면 실제 여유만큼만 쓴다(넘침·겹침 금지). 최소 24px 보장.
            const allow = rawAllow < TAB_ONLY_MIN_WRAP_WIDTH ? Math.max(24, rawAllow) : rawAllow;
            if (e.glyph.naturalWidth > allow) {
                e.glyph.setMaxWidth(allow);
            } else if (e.glyph.maxWidth > 0) {
                e.glyph.setMaxWidth(0);
            }
        }

        const w = e.glyph.width;
        let left: number;
        if (e.center) {
            // [freeLeft, boundRight] 안에서 가능한 한 anchor 중심 유지
            left = anchor - w / 2;
            if (left + w > boundRight) {
                left = boundRight - w;
            }
            if (left < freeLeft) {
                left = freeLeft;
            }
        } else {
            left = anchor;
            if (left + w > boundRight) {
                // 남은 공간이 부족하면 왼쪽 여유를 활용한다(앞 마디에 가사가 있으면 금지).
                left = allowLeftShift ? Math.max(freeLeft, boundRight - w) : Math.max(0, boundRight - w);
            }
        }
        if (left < 0) {
            left = 0;
        }

        if (left < rowRight + TAB_ONLY_MIN_EVENT_GAP) {
            const pushed = rowRight + TAB_ONLY_MIN_EVENT_GAP;
            if (pushed + w <= boundRight - 1 || pushed + w <= limitRight - 1) {
                left = pushed;
            } else {
                // 여유 공간이 없으면 다음 행으로 내려 글자가 절대 겹치지 않게 한다.
                rowY += rowH + TAB_ONLY_ROW_GAP;
                rowH = 0;
                rowRight = Number.NEGATIVE_INFINITY;
                left = Math.max(0, Math.min(left, limitRight - w));
            }
        }

        e.rowOffset = rowY;
        e.glyph.x = e.center ? left + w / 2 : left;
        e.glyph.y = rowY;
        rowRight = left + w;
        if (e.glyph.height > rowH) {
            rowH = e.glyph.height;
        }
        if (rowY + e.glyph.height > totalH) {
            totalH = rowY + e.glyph.height;
        }
    }
    return totalH;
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
        // 🚨 절 행 인덱스 유지: 빈 행("")을 삭제하면 2절/3절 기준선이 위로 당겨진다.
        //    모든 행이 공백일 때만 스킵한다.
        let any = false;
        const clean: string[] = [];
        for (const l of lines) {
            const t = l !== undefined && l !== null ? l.trim() : '';
            if (t.length > 0) {
                any = true;
            }
            clean.push(t);
        }
        // 배열 맨 뒤의 빈 행만 제거한다(선행·중간 빈 행은 절 인덱스라 유지).
        while (clean.length > 0 && clean[clean.length - 1] === '') {
            clean.pop();
        }
        if (!any || clean.length === 0) {
            return;
        }
        const text = clean.join('\u0001');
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
                if (b.lyrics && b.lyrics.length > 0 && b.lyrics.some(l => l !== undefined && l !== null && l.trim().length > 0)) {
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
 * 긴 문장은 maxWidth 를 넘으면 단어(한국어는 어절/글자) 경계에서 자동 줄바꿈한다.
 */
export class TabOnlyLyricsLinesGlyph extends EffectGlyph {
    private readonly _srcLines: string[];
    private _lines: string[];
    private _linePositions: number[] = [];
    private _naturalWidth = -1;
    public font: Font;
    public textAlign: TextAlign;
    /** 0 = 제한 없음 */
    public maxWidth = 0;

    public constructor(x: number, y: number, lines: string[], font: Font, textAlign: TextAlign) {
        super(x, y);
        this._srcLines = lines;
        this._lines = lines;
        this.font = font;
        this.textAlign = textAlign;
    }

    /** 줄바꿈 전(원래 행) 텍스트 최대 폭 */
    public get naturalWidth(): number {
        if (this._naturalWidth >= 0) {
            return this._naturalWidth;
        }
        const canvas = this.renderer.scoreRenderer.canvas!;
        canvas.font = this.font;
        let w = 0;
        for (const line of this._srcLines) {
            const size = canvas.measureText(line.length > 0 ? line : ' ');
            if (size.width > w) {
                w = size.width;
            }
        }
        this._naturalWidth = w;
        return w;
    }

    public setMaxWidth(maxWidth: number): void {
        if (this.maxWidth === maxWidth) {
            return;
        }
        this.maxWidth = maxWidth;
        this.doLayout();
    }

    private _wrapLines(canvas: ICanvas, lines: string[], maxWidth: number): string[] {
        const out: string[] = [];
        for (const line of lines) {
            if (line.length === 0) {
                out.push('');
                continue;
            }
            if (canvas.measureText(line).width <= maxWidth) {
                out.push(line);
                continue;
            }
            const tokens = line.split(/\s+/);
            let cur = '';
            for (const tok of tokens) {
                if (tok.length === 0) {
                    continue;
                }
                const cand = cur.length > 0 ? `${cur} ${tok}` : tok;
                if (canvas.measureText(cand).width <= maxWidth) {
                    cur = cand;
                    continue;
                }
                if (cur.length > 0) {
                    out.push(cur);
                    cur = '';
                }
                if (canvas.measureText(tok).width <= maxWidth) {
                    cur = tok;
                    continue;
                }
                // 단일 토큰이 허용 폭보다 큼 → 글자 단위로 분할
                let chunk = '';
                for (const ch of tok) {
                    const c2 = chunk + ch;
                    if (chunk.length > 0 && canvas.measureText(c2).width > maxWidth) {
                        out.push(chunk);
                        chunk = ch;
                    } else {
                        chunk = c2;
                    }
                }
                cur = chunk;
            }
            if (cur.length > 0) {
                out.push(cur);
            }
        }
        return out;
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
        this._lines = this.maxWidth > 0 ? this._wrapLines(canvas, this._srcLines, this.maxWidth) : this._srcLines;
        let y = 0;
        let w = 0;
        this._linePositions = [];
        for (const line of this._lines) {
            this._linePositions.push(y);
            const size = canvas.measureText(line.length > 0 ? line : ' ');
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
            if (this._lines[i].length === 0) {
                continue;
            }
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
        const h = alignTextOverlayEvents(renderer, this.events, false);
        if (h > this.height) {
            this.height = h;
        }
        this.x = 0;
        this.y = 0;
    }

    public override paint(cx: number, cy: number, canvas: ICanvas): void {
        for (const e of this.events) {
            e.glyph.paint(cx + this.x, cy + this.y, canvas);
        }
    }
}

/** 같은 시스템의 뒤쪽 마디에서 처음 나오는 하단 가사 이벤트(없으면 null) */
function firstTabOnlyBottomEvent(renderer: BarRendererBase): TabOnlyTextOverlayEvent | null {
    const be: any = (renderer as any).bottomEffects;
    const bands: any[] | undefined = be && be._bands;
    if (!bands) {
        return null;
    }
    for (const band of bands) {
        if (band.isEmpty || !(band.info instanceof TabOnlyBottomLyricsEffectInfo)) {
            continue;
        }
        for (const g of band.iterateAllGlyphs()) {
            const gg = g as TabOnlyBottomLyricsGlyph;
            if (gg && gg.events && gg.events.length > 0) {
                return gg.events[0];
            }
        }
    }
    return null;
}

/**
 * 시스템 단위 가용 폭 한계를 계산한다(마디 로컬 좌표 px).
 *  - rightLimit  = 시스템 마지막 마디 우측 끝까지
 *  - nextEventBound = 뒤쪽 마디 첫 하단 가사 이벤트의 왼쪽 경계(있으면 그 앞까지만 사용)
 */

/**
 * 뒤쪽 마디 j 의 첫 하단 가사 이벤트가 최종적으로 시작할 '가장 왼쪽' 위치를 예측한다(보수적).
 * 뒤 마디가 좁아 줄바꿈 후 왼쪽으로 당겨지는 경우까지 반영해 앞 마디 글리프와 겹침을 막는다.
 */
function predictNextBottomLeft(list: BarRendererBase[], j: number, dx: number): number {
    const r = list[j];
    const ev = firstTabOnlyBottomEvent(r);
    if (!ev) {
        return dx;
    }
    const curve = buildBarBeatPoints(r, r.beatGlyphsStart, r.postBeatGlyphsStart);
    const ax = timeToX(curve, ev.time);
    const len = list.length;
    let nextRight = 0;
    for (let k = j; k < len; k++) {
        nextRight += list[k].width;
    }
    let nb: number | undefined;
    let ndx = 0;
    for (let m = j + 1; m < len; m++) {
        ndx += list[m - 1].width;
        const e2 = firstTabOnlyBottomEvent(list[m]);
        if (!e2) {
            continue;
        }
        const c2 = buildBarBeatPoints(list[m], list[m].beatGlyphsStart, list[m].postBeatGlyphsStart);
        const half2 = e2.center ? (e2.glyph as TabOnlyLyricsLinesGlyph).naturalWidth / 2 : 0;
        nb = ndx + timeToX(c2, e2.time) - half2;
        break;
    }
    const bound = nb !== undefined ? Math.min(nextRight, nb) : nextRight;
    const allow = Math.max(24, bound - TAB_ONLY_MIN_EVENT_GAP);
    const lg = ev.glyph as TabOnlyLyricsLinesGlyph;
    const w = Math.min(lg.naturalWidth, allow);
    if (ev.center) {
        return dx + Math.max(0, Math.min(ax - w / 2, bound - w));
    }
    if (ax + w <= bound) {
        return dx + ax;
    }
    return dx + Math.max(0, bound - w);
}

function computeTabOnlyBottomBounds(renderer: BarRendererBase): TabOnlyTextAlignBounds {
    const staff = renderer.staff;
    if (!staff || !staff.barRenderers || staff.barRenderers.length === 0) {
        return {};
    }
    const list = staff.barRenderers;
    const idx = renderer.index;
    if (idx < 0 || idx >= list.length) {
        return {};
    }
    // 🚨 정렬 시점에는 뒤쪽 마디의 x 가 아직 확정되지 않을 수 있다(0).
    //    마디 렌더러는 x 축으로 빈틈없이 타일링되므로 폭 누적으로 상대 위치를 계산한다.
    let rightLimit = 0;
    for (let k = idx; k < list.length; k++) {
        rightLimit += list[k].width;
    }
    let dx = 0;
    let nextEventBound: number | undefined;
    for (let j = idx + 1; j < list.length; j++) {
        dx += list[j - 1].width;
        const r = list[j];
        const ev = firstTabOnlyBottomEvent(r);
        if (!ev) {
            continue;
        }
        // 8px 안전 여유: 예측 오차(줄바꿈 폭 추정)로 인한 미세 겹침까지 차단
        nextEventBound = Math.max(0, predictNextBottomLeft(list, j, dx) - 8);
        break;
    }
    // 좌측 시프트는 항상 허용한다 — 앞 마디는 predictNextBottomLeft() 로 이 마디의
    //  최소 시작 위치(보수적)까지만 쓰므로 겹치지 않는다.
    return { rightLimit, nextEventBound, noLeftShift: false };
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

    public alignToRenderer(renderer: BarRendererBase, bounds?: TabOnlyTextAlignBounds): void {
        const h = alignTextOverlayEvents(renderer, this.events, true, bounds);
        // 줄바꿈/행 이동으로 높이는 늘거나 줄 수 있다 → 최종 실측값으로 항상 갱신.
        this.height = h > 0 ? h + TabOnlyBottomLyricsGlyph.GAP_TOP : 0;
        this.x = 0;
        this.y = 0;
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
        let h = 0;
        let found = false;
        for (const g of band.iterateAllGlyphs()) {
            if (g instanceof TabOnlyTextOverlayGlyph) {
                g.alignToRenderer(band.renderer);
                found = true;
                if (g.height > h) {
                    h = g.height;
                }
            }
        }
        if (!found) {
            return;
        }
        band.height = h;
        band.originalHeight = h;
        const slot = band.slot;
        if (slot && slot.shared && slot.shared.uniqueEffectId === band.info.effectId) {
            slot.shared.height = h;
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
        let h = 0;
        let found = false;
        const bounds = computeTabOnlyBottomBounds(band.renderer);
        for (const g of band.iterateAllGlyphs()) {
            if (g instanceof TabOnlyBottomLyricsGlyph) {
                g.alignToRenderer(band.renderer, bounds);
                found = true;
                if (g.height > h) {
                    h = g.height;
                }
            }
        }
        if (!found) {
            return;
        }
        // 🚨 예비 레이아웃(좁은 폭)에서 커진 높이가 최종 폭에서 줄어들지 않던 단방향 갱신 버그 수정:
        //    증가·감소 모두 최종 실측값으로 반영하고, 슬롯 공유 높이도 함께 갱신한다.
        band.height = h;
        band.originalHeight = h;
        const slot = band.slot;
        if (slot && slot.shared && slot.shared.uniqueEffectId === band.info.effectId) {
            slot.shared.height = h;
        }
    }
}
