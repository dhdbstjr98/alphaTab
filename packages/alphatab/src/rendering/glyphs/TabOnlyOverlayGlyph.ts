import type { Bar } from '@coderline/alphatab/model/Bar';
import type { Beat } from '@coderline/alphatab/model/Beat';
import type { Chord } from '@coderline/alphatab/model/Chord';
import type { Font } from '@coderline/alphatab/model/Font';
import { GraceType } from '@coderline/alphatab/model/GraceType';
import type { Staff } from '@coderline/alphatab/model/Staff';
import { NotationElement } from '@coderline/alphatab/NotationSettings';
import { type ICanvas, TextAlign } from '@coderline/alphatab/platform/ICanvas';
import type { BarRendererBase } from '@coderline/alphatab/rendering/BarRendererBase';
import { EffectGlyph } from '@coderline/alphatab/rendering/glyphs/EffectGlyph';
import { ScoreBarRenderer } from '@coderline/alphatab/rendering/ScoreBarRenderer';
import { StaveProfile } from '@coderline/alphatab/StaveProfile';

/**
 * BandPlayer patch: TAB 전용 보기 모드(StaveProfile.Tab) 보완 로직.
 *
 * 오선보(standard notation) 보표가 렌더되지 않는 TAB 전용 모드에서,
 * 같은 트랙의 오선보 보표에 붙어 있는 코드(<harmony>)를 마디 내 상대 시간 기준으로
 * TAB 렌더러에 다시 배치한다. `<lyric>`/`<words>` 가사는 TabOnlyTextEffects.ts 의
 * 하단 가사 EffectInfo 가 담당한다(v2 — v1 상단 가사 오버레이 경로는 제거).
 *
 * 모든 함수는 "TAB 전용 보표 + 같은 트랙에 오선보 보표 존재 + 대표 TAB 보표" 조건에서만
 * 동작하므로 Default(오선보+TAB) 렌더링에는 영향을 주지 않는다.
 */

/**
 * TAB 전용 보기 모드에서만 쓰이는 대표 TAB 보표인지 판정한다.
 * (오선보 보표가 같은 트랙에 존재하고, 이 보표가 첫 번째 TAB 전용 보표일 때)
 */
export function isTabOnlyRepresentativeStaff(staff: Staff): boolean {
    if (!staff.showTablature || staff.showStandardNotation) {
        return false;
    }
    const track = staff.track;
    if (!track) {
        return false;
    }
    const rep = track.staves.find(s => s.showTablature && !s.showStandardNotation);
    if (!rep || rep.index !== staff.index) {
        return false;
    }
    return track.staves.some(s => s.showStandardNotation && s.index !== staff.index);
}

/**
 * 현재 렌더링이 오선보 보표를 포함하지 않는 TAB 전용 프로파일인지 판정한다.
 * 🚨 TabMixed(오선보 없이 마디선/리듬표시 제거된 멀티트랙 보기)와 구분하기 위해
 *    staveProfile === StaveProfile.Tab 까지 엄격히 확인한다.
 */
export function isTabOnlyRendering(renderer: BarRendererBase): boolean {
    const layout = renderer.scoreRenderer.layout;
    if (!layout) {
        return false;
    }
    const settings = renderer.settings;
    if (!settings || !settings.display || settings.display.staveProfile !== StaveProfile.Tab) {
        return false;
    }
    return !layout.profile.has(ScoreBarRenderer.StaffId);
}

/**
 * 같은 트랙의 오선보 보표를 찾는다(TAB 전용 모드에서만).
 */
export function getTabOnlyStandardSiblingStaff(staff: Staff): Staff | null {
    if (!isTabOnlyRepresentativeStaff(staff)) {
        return null;
    }
    const std = staff.track.staves.find(s => s.showStandardNotation && s.index !== staff.index);
    return std || null;
}

/**
 * 같은 마디 인덱스의 오선보 Bar 를 찾는다.
 */
export function getTabOnlySiblingBar(bar: Bar): Bar | null {
    const std = getTabOnlyStandardSiblingStaff(bar.staff);
    if (!std || std.bars.length <= bar.index) {
        return null;
    }
    return std.bars[bar.index];
}

/** 같은 마디 안 코드 글리프 간 최소 수평 간격(px) */
const TAB_ONLY_CHORD_GAP = 6;

export interface TabOnlyOverlayEvent {
    /** 마디 시작 기준 displayStart(틱) */
    time: number;
    glyph: EffectGlyph;
}

/**
 * 마디 안 beat 시간→x 보간 곡선을 만든다(코드/가사/주법 오버레이 공용 유틸).
 */
export function buildBarBeatPoints(renderer: BarRendererBase, startX: number, endX: number): { t: number; x: number }[] {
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

/**
 * 보간 곡선에서 시간(틱) → x 좌표.
 */
export function timeToX(curve: { t: number; x: number }[], t: number): number {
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

/**
 * 코드 이벤트를 모은다(TAB 보표 자체 코드 + 오선보 보표 코드).
 * 🚨 중복 제거는 `displayStart + chord.name` 기준이다 — 같은 시점에 서로 다른 코드가
 *    있으면 유실하지 않는다. TAB 첫 beat 에 자체 코드가 있어도 같은 마디의 다른 시점
 *    오선보 코드가 합성 오버레이로 유지된다.
 */
export function collectTabOnlyChordEvents(renderer: BarRendererBase, tabBar: Bar, stdBar: Bar | null): TabOnlyOverlayEvent[] {
    const events: TabOnlyOverlayEvent[] = [];
    const seen = new Set<string>();
    const font = renderer.resources.elementFonts.get(NotationElement.EffectChordNames)!;
    const add = (b: Beat): void => {
        if (!b.hasChord) {
            return;
        }
        const chord = b.chord;
        if (!chord) {
            return;
        }
        const key = `${b.displayStart}\u0001${chord.name}`;
        if (seen.has(key)) {
            return;
        }
        seen.add(key);
        const g = new TabOnlyChordGlyph(0, 0, chord, font);
        g.beat = b;
        events.push({ time: b.displayStart, glyph: g });
    };
    for (const v of tabBar.voices) {
        for (const b of v.beats) {
            add(b);
        }
    }
    if (stdBar) {
        for (const v of stdBar.voices) {
            for (const b of v.beats) {
                add(b);
            }
        }
    }
    events.sort((a, b) => a.time - b.time);
    return events;
}

/**
 * 마디에 (TAB 자체든 오선보든) 코드 이벤트가 하나라도 있는지.
 */
export function hasTabOnlyChordEvents(tabBar: Bar, stdBar: Bar | null): boolean {
    for (const bar of stdBar ? [tabBar, stdBar] : [tabBar]) {
        for (const v of bar.voices) {
            for (const b of v.beats) {
                if (b.hasChord && b.chord) {
                    return true;
                }
            }
        }
    }
    return false;
}

/**
 * 코드 심볼 글리프. 원본 Chord 객체를 직접 참조하므로 transposeScore() 가
 * chord.name 을 바꾸면 다음 렌더에서 자동으로 전조된 이름이 표시된다.
 */
export class TabOnlyChordGlyph extends EffectGlyph {
    private readonly _chord: Chord;
    private readonly _font: Font;

    public constructor(x: number, y: number, chord: Chord, font: Font) {
        super(x, y);
        this._chord = chord;
        this._font = font;
    }

    public override doLayout(): void {
        const canvas = this.renderer.scoreRenderer.canvas!;
        canvas.font = this._font;
        const size = canvas.measureText(this._chord.name);
        this.width = size.width;
        this.height = this._font.size;
    }

    public override paint(cx: number, cy: number, canvas: ICanvas): void {
        const color = canvas.color;
        canvas.font = this._font;
        const oldAlign = canvas.textAlign;
        canvas.textAlign = TextAlign.Center;
        canvas.fillText(this._chord.name, cx + this.x + this.width / 2, cy + this.y);
        canvas.textAlign = oldAlign;
        canvas.color = color;
    }
}

/**
 * 한 마디의 코드 이벤트를 담는 합성 글리프.
 * EffectBand 높이 계산에 참여하고, alignToRenderer() 가 마디 내 상대 시간으로
 * 각 자식 글리프의 x 좌표를 배치한다(최근접 beat 귀속/첫 beat 몰아넣기 금지).
 */
export class TabOnlyOverlayGlyph extends EffectGlyph {
    public events: TabOnlyOverlayEvent[] = [];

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

    /**
     * 마디 내 상대 시간(틱) → x 좌표. TAB beat 가 있으면 그 beat 의 onTimeX,
     * 없으면 인접 beat(또는 마디 음악 영역 경계) 사이를 선형 보간한다.
     */
    public alignToRenderer(renderer: BarRendererBase): void {
        const startX = renderer.beatGlyphsStart;
        const endX = renderer.postBeatGlyphsStart;
        const curve = buildBarBeatPoints(renderer, startX, endX);

        const n = this.events.length;
        const widths: number[] = new Array(n);
        const lefts: number[] = new Array(n);
        // 1) 순방향 배치: 시간순 anchor 중심 + 앞 글리프와 최소 간격 확보
        let prevRight = Number.NEGATIVE_INFINITY;
        for (let i = 0; i < n; i++) {
            const e = this.events[i];
            const w = e.glyph.width;
            widths[i] = w;
            let gx = timeToX(curve, e.time) - w / 2;
            if (prevRight !== Number.NEGATIVE_INFINITY && gx < prevRight + TAB_ONLY_CHORD_GAP) {
                gx = prevRight + TAB_ONLY_CHORD_GAP;
            }
            lefts[i] = gx;
            prevRight = gx + w;
        }
        // 2) 마디 우측 경계를 넘으면 오른쪽에서 왼쪽으로 되밀기(back-push) — 간격 유지
        let rightEdge = Math.max(0, renderer.width);
        for (let i = n - 1; i >= 0; i--) {
            if (lefts[i] + widths[i] > rightEdge) {
                lefts[i] = rightEdge - widths[i];
            }
            rightEdge = lefts[i] - TAB_ONLY_CHORD_GAP;
        }
        // 3) 마디 왼쪽 경계(0) 미만이면 0 에서 시작해 순방향 간격 재확보
        let leftEdge = 0;
        for (let i = 0; i < n; i++) {
            if (lefts[i] < leftEdge) {
                lefts[i] = leftEdge;
            }
            leftEdge = lefts[i] + widths[i] + TAB_ONLY_CHORD_GAP;
        }
        // 4) 확정 좌표 반영 + 전체 배치 폭 갱신
        let minLeft = Number.POSITIVE_INFINITY;
        let maxRight = Number.NEGATIVE_INFINITY;
        for (let i = 0; i < n; i++) {
            const e = this.events[i];
            e.glyph.x = lefts[i];
            if (lefts[i] < minLeft) {
                minLeft = lefts[i];
            }
            if (lefts[i] + widths[i] > maxRight) {
                maxRight = lefts[i] + widths[i];
            }
        }
        if (n > 0) {
            this.width = Math.max(0, maxRight - minLeft);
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
