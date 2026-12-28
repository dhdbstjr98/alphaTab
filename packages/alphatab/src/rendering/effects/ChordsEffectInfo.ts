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
        if (beat.hasChord) {
            return true;
        }
        // BandPlayer patch: TAB 전용 보기 모드에서만 같은 트랙 오선보 보표의 코드를
        // 마디 첫 beat 에 합성 글리프로 한 번만 생성한다(마디 내 시간 기준 배치).
        if (!renderer || !isTabOnlyRendering(renderer)) {
            return false;
        }
        if (beat.voice.index !== 0 || beat.index !== 0) {
            return false;
        }
        const sibling = getTabOnlySiblingBar(beat.voice.bar);
        return !!sibling && hasTabOnlyChordEvents(beat.voice.bar, sibling);
    }

    public createNewGlyph(renderer: BarRendererBase, beat: Beat): EffectGlyph {
        if (!beat.hasChord) {
            const overlay = new TabOnlyOverlayGlyph(0, 0);
            const sibling = getTabOnlySiblingBar(beat.voice.bar);
            if (sibling) {
                overlay.events = collectTabOnlyChordEvents(renderer, beat.voice.bar, sibling);
            }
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
