import type { Beat } from '@coderline/alphatab/model/Beat';
import { NotationElement } from '@coderline/alphatab/NotationSettings';
import { TextAlign } from '@coderline/alphatab/platform/ICanvas';
import type { BarRendererBase } from '@coderline/alphatab/rendering/BarRendererBase';
import { EffectBarGlyphSizing } from '@coderline/alphatab/rendering/EffectBarGlyphSizing';
import type { EffectGlyph } from '@coderline/alphatab/rendering/glyphs/EffectGlyph';
import { LyricsGlyph } from '@coderline/alphatab/rendering/glyphs/LyricsGlyph';
import { isTabOnlyRendering, isTabOnlyRepresentativeStaff } from '@coderline/alphatab/rendering/glyphs/TabOnlyOverlayGlyph';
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
        // BandPlayer patch: TAB 전용 보기 모드의 대표 TAB 보표에서는 하단
        // TabOnlyBottomLyricsEffectInfo 가 <lyric> + <words> 가사를 리듬 최하단 아래에 그리므로
        // 상단 밴드 경로를 비활성화한다. (v1 의 상단 합성 가사 오버레이 경로는 v2 에서 제거)
        // 오선보+TAB Default 렌더링에는 영향 없음.
        if (renderer && isTabOnlyRendering(renderer) && isTabOnlyRepresentativeStaff(beat.voice.bar.staff)) {
            return false;
        }
        return !!beat.lyrics;
    }

    public createNewGlyph(renderer: BarRendererBase, beat: Beat): EffectGlyph {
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
}
