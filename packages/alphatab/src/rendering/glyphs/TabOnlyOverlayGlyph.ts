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
import { LyricsGlyph } from '@coderline/alphatab/rendering/glyphs/LyricsGlyph';
import { ScoreBarRenderer } from '@coderline/alphatab/rendering/ScoreBarRenderer';

/**
 * BandPlayer patch: TAB 전용 보기 모드(StaveProfile.Tab) 보완 로직.
 *
 * 오선보(standard notation) 보표가 렌더되지 않는 TAB 전용 모드에서,
 * 같은 트랙의 오선보 보표에 붙어 있는 코드(<harmony>)·가사(<lyric>)를
 * 마디 내 상대 시간 기준으로 TAB 렌더러에 다시 배치한다.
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
 */
export function isTabOnlyRendering(renderer: BarRendererBase): boolean {
    const layout = renderer.scoreRenderer.layout;
    if (!layout) {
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

export interface TabOnlyOverlayEvent {
    /** 마디 시작 기준 displayStart(틱) */
    time: number;
    glyph: EffectGlyph;
}

function collectTabBeatTimes(bar: Bar, predicate: (b: Beat) => boolean): Set<number> {
    const times = new Set<number>();
    for (const v of bar.voices) {
        for (const b of v.beats) {
            if (predicate(b)) {
                times.add(b.displayStart);
            }
        }
    }
    return times;
}

/**
 * 오선보 보표의 코드 이벤트를 모은다. TAB 보표에 같은 시점의 코드가 이미 있으면 제외한다.
 */
export function collectTabOnlyChordEvents(renderer: BarRendererBase, tabBar: Bar, stdBar: Bar): TabOnlyOverlayEvent[] {
    const events: TabOnlyOverlayEvent[] = [];
    const tabChordTimes = collectTabBeatTimes(tabBar, b => b.hasChord);
    const seen = new Set<number>();
    const font = renderer.resources.elementFonts.get(NotationElement.EffectChordNames)!;
    for (const v of stdBar.voices) {
        for (const b of v.beats) {
            if (!b.hasChord) {
                continue;
            }
            const t = b.displayStart;
            if (tabChordTimes.has(t) || seen.has(t)) {
                continue;
            }
            seen.add(t);
            const chord = b.chord;
            if (!chord) {
                continue;
            }
            const g = new TabOnlyChordGlyph(0, 0, chord, font);
            g.beat = b;
            events.push({ time: t, glyph: g });
        }
    }
    events.sort((a, b) => a.time - b.time);
    return events;
}

/**
 * 오선보 보표의 <lyric> 가사 이벤트를 모은다. TAB 보표에 같은 시점의 가사가 이미 있으면 제외한다.
 */
export function collectTabOnlyLyricEvents(renderer: BarRendererBase, tabBar: Bar, stdBar: Bar): TabOnlyOverlayEvent[] {
    const events: TabOnlyOverlayEvent[] = [];
    const tabLyricTimes = collectTabBeatTimes(tabBar, b => !!b.lyrics && b.lyrics.length > 0);
    const seen = new Set<number>();
    const font = renderer.resources.elementFonts.get(NotationElement.EffectLyrics)!;
    for (const v of stdBar.voices) {
        for (const b of v.beats) {
            if (!b.lyrics || b.lyrics.length === 0) {
                continue;
            }
            const t = b.displayStart;
            if (tabLyricTimes.has(t) || seen.has(t)) {
                continue;
            }
            seen.add(t);
            const g = new LyricsGlyph(0, 0, b.lyrics, font, TextAlign.Center);
            g.beat = b;
            events.push({ time: t, glyph: g });
        }
    }
    events.sort((a, b) => a.time - b.time);
    return events;
}

export function hasTabOnlyChordEvents(tabBar: Bar, stdBar: Bar): boolean {
    const tabChordTimes = collectTabBeatTimes(tabBar, b => b.hasChord);
    for (const v of stdBar.voices) {
        for (const b of v.beats) {
            if (b.hasChord && !tabChordTimes.has(b.displayStart)) {
                return true;
            }
        }
    }
    return false;
}

export function hasTabOnlyLyricEvents(tabBar: Bar, stdBar: Bar): boolean {
    const tabLyricTimes = collectTabBeatTimes(tabBar, b => !!b.lyrics && b.lyrics.length > 0);
    for (const v of stdBar.voices) {
        for (const b of v.beats) {
            if (b.lyrics && b.lyrics.length > 0 && !tabLyricTimes.has(b.displayStart)) {
                return true;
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
 * 한 마디의 코드/가사 이벤트를 담는 합성 글리프.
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
        const canvas = this.renderer.scoreRenderer.canvas!;
        for (const e of this.events) {
            e.glyph.renderer = this.renderer;
            e.glyph.doLayout();
            if (e.glyph.width <= 0) {
                // LyricsGlyph 는 높이만 계산하므로 폭을 직접 측정한다.
                const g = e.glyph as LyricsGlyph;
                if (g.font && g.lines) {
                    canvas.font = g.font;
                    for (const line of g.lines) {
                        const size = canvas.measureText(line.length > 0 ? line : ' ');
                        if (size.width > e.glyph.width) {
                            e.glyph.width = size.width;
                        }
                    }
                }
            }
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

        const xAt = (t: number): number => {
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
        };

        for (const e of this.events) {
            const w = e.glyph.width;
            let gx = xAt(e.time) - w / 2;
            // 마디 렌더러 좌표계 기준 [0, width] 안에만 유지한다(오선보 Default 와 동일하게
            // 마디 첫 beat 코드는 clef 영역으로 살짝 넘칠 수 있지만 마디 밖으로는 나가지 않는다).
            const maxX = Math.max(0, renderer.width - w);
            if (gx < 0) {
                gx = 0;
            }
            if (gx > maxX) {
                gx = maxX;
            }
            e.glyph.x = gx;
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
