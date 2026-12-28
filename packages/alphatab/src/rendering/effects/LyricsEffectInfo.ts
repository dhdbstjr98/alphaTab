import type { Beat } from '@coderline/alphatab/model/Beat';
import { NotationElement } from '@coderline/alphatab/NotationSettings';
import { TextAlign } from '@coderline/alphatab/platform/ICanvas';
import type { BarRendererBase } from '@coderline/alphatab/rendering/BarRendererBase';
import type { EffectBand } from '@coderline/alphatab/rendering/EffectBand';
import { EffectBarGlyphSizing } from '@coderline/alphatab/rendering/EffectBarGlyphSizing';
import type { EffectGlyph } from '@coderline/alphatab/rendering/glyphs/EffectGlyph';
import { LyricsGlyph } from '@coderline/alphatab/rendering/glyphs/LyricsGlyph';
import {
    collectTabOnlyLyricEvents,
    getTabOnlySiblingBar,
    hasTabOnlyLyricEvents,
    isTabOnlyRendering,
    isTabOnlyRepresentativeStaff,
    TabOnlyOverlayGlyph
} from '@coderline/alphatab/rendering/glyphs/TabOnlyOverlayGlyph';
import { EffectInfo } from '@coderline/alphatab/rendering/EffectInfo';
import type { Settings } from '@coderline/alphatab/Settings';

/**
 * @internal
 */
export class LyricsEffectInfo extends EffectInfo {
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
        // BandPlayer patch: TAB 전용 보기 모드에서는 하단(TabOnlyBottomLyricsEffectInfo) 경로가
        // <lyric> + <words> 가사를 리듬 최하단 아래에 그리므로 상단 밴드 경로를 비활성화한다.
        // (오선보+TAB Default 렌더링에는 영향 없음)
        if (renderer && isTabOnlyRendering(renderer) && isTabOnlyRepresentativeStaff(beat.voice.bar.staff)) {
            return false;
        }
        if (beat.lyrics) {
            return true;
        }
        // BandPlayer patch: TAB 전용 보기 모드에서만 같은 트랙 오선보 보표의 <lyric> 가사를
        // 마디 첫 beat 에 합성 글리프로 한 번만 생성한다(마디 내 시간 기준 배치).
        if (!renderer || !isTabOnlyRendering(renderer)) {
            return false;
        }
        if (beat.voice.index !== 0 || beat.index !== 0) {
            return false;
        }
        const sibling = getTabOnlySiblingBar(beat.voice.bar);
        return !!sibling && hasTabOnlyLyricEvents(beat.voice.bar, sibling);
    }

    public createNewGlyph(renderer: BarRendererBase, beat: Beat): EffectGlyph {
        if (!beat.lyrics) {
            const overlay = new TabOnlyOverlayGlyph(0, 0);
            const sibling = getTabOnlySiblingBar(beat.voice.bar);
            if (sibling) {
                overlay.events = collectTabOnlyLyricEvents(renderer, beat.voice.bar, sibling);
            }
            return overlay;
        }
        return new LyricsGlyph(
            0,
            0,
            beat.lyrics!,
            renderer.resources.elementFonts.get(NotationElement.EffectLyrics)!,
            TextAlign.Center
        );
    }

    public canExpand(_from: Beat, _to: Beat): boolean {
        return true;
    }

    public override onAlignGlyphs(band: EffectBand): void {
        for (const g of band.iterateAllGlyphs()) {
            if (g instanceof TabOnlyOverlayGlyph) {
                g.alignToRenderer(band.renderer);
            }
        }
    }
}
