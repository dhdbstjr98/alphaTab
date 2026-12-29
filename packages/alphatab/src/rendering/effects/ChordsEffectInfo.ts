import type { Beat } from '@coderline/alphatab/model/Beat';
import { TextAlign } from '@coderline/alphatab/platform/ICanvas';
import type { BarRendererBase } from '@coderline/alphatab/rendering/BarRendererBase';
import type { EffectBand } from '@coderline/alphatab/rendering/EffectBand';
import { EffectBarGlyphSizing } from '@coderline/alphatab/rendering/EffectBarGlyphSizing';
import type { EffectGlyph } from '@coderline/alphatab/rendering/glyphs/EffectGlyph';
import { TextGlyph } from '@coderline/alphatab/rendering/glyphs/TextGlyph';
import {
    collectTabOnlyChordEvents,
    getTabOnlySiblingBar,
    hasTabOnlyChordEvents,
    isTabOnlyRendering,
    isTabOnlyRepresentativeStaff,
    TabOnlyOverlayGlyph
} from '@coderline/alphatab/rendering/glyphs/TabOnlyOverlayGlyph';
import { EffectInfo } from '@coderline/alphatab/rendering/EffectInfo';
import type { Settings } from '@coderline/alphatab/Settings';
import { NotationElement } from '@coderline/alphatab/NotationSettings';
import { ChordDiagramGlyph } from '@coderline/alphatab/rendering/glyphs/ChordDiagramGlyph';

/**
 * @internal
 */
export class ChordsEffectInfo extends EffectInfo {
    public get notationElement(): NotationElement {
        return NotationElement.EffectChordNames;
    }

    public get hideOnMultiTrack(): boolean {
        return false;
    }

    public get canShareBand(): boolean {
        return true;
    }

    public get sizingMode(): EffectBarGlyphSizing {
        return EffectBarGlyphSizing.SingleOnBeat;
    }

    public shouldCreateGlyph(_settings: Settings, beat: Beat, renderer?: BarRendererBase): boolean {
        // BandPlayer patch: TAB 전용 대표 보표에서는 마디 첫 beat 에 합성 오버레이 글리프 하나만
        // 만든다. TAB 첫 beat 에 자체 코드(beat.hasChord)가 있어도 같은 마디 다른 시점의 오선보
        // 코드가 누락되지 않도록, 오버레이가 TAB 자체 코드 + 오선보 코드를 모두 통합 수집한다.
        if (renderer && isTabOnlyRendering(renderer) && isTabOnlyRepresentativeStaff(beat.voice.bar.staff)) {
            if (beat.voice.index !== 0 || beat.index !== 0) {
                return false;
            }
            return hasTabOnlyChordEvents(beat.voice.bar, getTabOnlySiblingBar(beat.voice.bar));
        }
        if (beat.hasChord) {
            return true;
        }
        return false;
    }

    public createNewGlyph(renderer: BarRendererBase, beat: Beat): EffectGlyph {
        if (isTabOnlyRendering(renderer) && isTabOnlyRepresentativeStaff(beat.voice.bar.staff)) {
            const overlay = new TabOnlyOverlayGlyph(0, 0);
            overlay.events = collectTabOnlyChordEvents(renderer, beat.voice.bar, getTabOnlySiblingBar(beat.voice.bar));
            return overlay;
        }
        const showDiagram = beat.voice.bar.staff.track.score.stylesheet.globalDisplayChordDiagramsInScore;
        return showDiagram
            ? new ChordDiagramGlyph(0, 0, beat.chord!, NotationElement.EffectChordNames, true)
            : new TextGlyph(
                  0,
                  0,
                  beat.chord!.name,
                  renderer.resources.elementFonts.get(NotationElement.EffectChordNames)!,
                  TextAlign.Center
              );
    }

    public canExpand(_from: Beat, _to: Beat): boolean {
        return false;
    }

    public override onAlignGlyphs(band: EffectBand): void {
        for (const g of band.iterateAllGlyphs()) {
            if (g instanceof TabOnlyOverlayGlyph) {
                g.alignToRenderer(band.renderer);
            }
        }
    }
}
