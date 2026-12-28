import { BeatSubElement } from '@coderline/alphatab/model/Beat';
import { AccentuationType } from '@coderline/alphatab/model/AccentuationType';
import { Duration } from '@coderline/alphatab/model/Duration';
import { GraceType } from '@coderline/alphatab/model/GraceType';
import { type Note, NoteSubElement } from '@coderline/alphatab/model/Note';
import { TabRhythmMode } from '@coderline/alphatab/NotationSettings';
import { NoteXPosition, NoteYPosition } from '@coderline/alphatab/rendering/BarRendererBase';
import { AccentuationGlyph } from '@coderline/alphatab/rendering/glyphs/AccentuationGlyph';
import { ArticStaccatoAboveGlyph } from '@coderline/alphatab/rendering/glyphs/ArticStaccatoAboveGlyph';
import { AugmentationDotGlyph } from '@coderline/alphatab/rendering/glyphs/AugmentationDotGlyph';
import { BeatOnNoteGlyphBase } from '@coderline/alphatab/rendering/glyphs/BeatOnNoteGlyphBase';
import type { Glyph } from '@coderline/alphatab/rendering/glyphs/Glyph';
import { NoteNumberGlyph } from '@coderline/alphatab/rendering/glyphs/NoteNumberGlyph';
import { SlashNoteHeadGlyph } from '@coderline/alphatab/rendering/glyphs/SlashNoteHeadGlyph';
import { TabNoteChordGlyph } from '@coderline/alphatab/rendering/glyphs/TabNoteChordGlyph';
import { TabRestGlyph } from '@coderline/alphatab/rendering/glyphs/TabRestGlyph';
import { isTabOnlyRendering, isTabOnlyRepresentativeStaff } from '@coderline/alphatab/rendering/glyphs/TabOnlyOverlayGlyph';
import { TremoloPickingGlyph } from '@coderline/alphatab/rendering/glyphs/TremoloPickingGlyph';
import type { TabBarRenderer } from '@coderline/alphatab/rendering/TabBarRenderer';
import type { BeatBounds } from '@coderline/alphatab/rendering/utils/BeatBounds';

/**
 * @internal
 */
export class TabBeatGlyph extends BeatOnNoteGlyphBase {
    public slash: SlashNoteHeadGlyph | null = null;
    public noteNumbers: TabNoteChordGlyph | null = null;
    public restGlyph: TabRestGlyph | null = null;

    protected override get effectElement() {
        return BeatSubElement.GuitarTabEffects;
    }

    public override getNoteX(note: Note, requestedPosition: NoteXPosition): number {
        if (this.slash) {
            let pos = this.slash.x;
            switch (requestedPosition) {
                case NoteXPosition.Left:
                    break;
                case NoteXPosition.Center:
                    pos += this.slash.width / 2;
                    break;
                case NoteXPosition.Right:
                    pos += this.slash.width;
                    break;
            }
            return pos;
        }
        return this.noteNumbers ? this.noteNumbers.getNoteX(note, requestedPosition) : 0;
    }

    public override getNoteY(note: Note, requestedPosition: NoteYPosition): number {
        return this.noteNumbers ? this.noteNumbers.getNoteY(note, requestedPosition) : 0;
    }

    public override getRestY(requestedPosition: NoteYPosition): number {
        const g = this.restGlyph;
        if (g) {
            switch (requestedPosition) {
                case NoteYPosition.TopWithStem:
                    return g.getBoundingBoxTop() - this.renderer.smuflMetrics.getStemLength(Duration.Quarter, true);
                case NoteYPosition.Top:
                    return g.getBoundingBoxTop();
                case NoteYPosition.Center:
                case NoteYPosition.StemUp:
                case NoteYPosition.StemDown:
                    return g.getBoundingBoxTop() + g.height / 2;
                case NoteYPosition.Bottom:
                    return g.getBoundingBoxTop();
                case NoteYPosition.BottomWithStem:
                    return g.getBoundingBoxBottom() + this.renderer.smuflMetrics.getStemLength(Duration.Quarter, true);
            }
        }
        return 0;
    }

    public override getLowestNoteY(requestedPosition: NoteYPosition): number {
        return this.noteNumbers ? this.noteNumbers.getLowestNoteY(requestedPosition) : 0;
    }

    public override getHighestNoteY(requestedPosition: NoteYPosition): number {
        return this.noteNumbers ? this.noteNumbers.getHighestNoteY(requestedPosition) : 0;
    }

    public override buildBoundingsLookup(beatBounds: BeatBounds, cx: number, cy: number) {
        if (this.noteNumbers) {
            this.noteNumbers.buildBoundingsLookup(beatBounds, cx + this.x, cy + this.y);
        }
    }

    public override doLayout(): void {
        const tabRenderer: TabBarRenderer = this.renderer as TabBarRenderer;

        const centeredEffectGlyphs: Glyph[] = [];
        if (!this.container.beat.isRest) {
            //
            // Note numbers
            const isGrace: boolean =
                this.renderer.settings.notation.smallGraceTabNotes && this.container.beat.graceType !== GraceType.None;

            let beatEffects: Map<string, Glyph>;

            if (this.container.beat.slashed && !this.container.beat.notes.some(x => x.isTieDestination as boolean)) {
                const line = Math.floor((this.renderer.bar.staff.tuning.length - 1) / 2);
                const slashY = tabRenderer.getLineY(line);
                const slashNoteHead = new SlashNoteHeadGlyph(0, slashY, this.container.beat);
                slashNoteHead.noteHeadElement = NoteSubElement.GuitarTabFretNumber;
                slashNoteHead.effectElement = BeatSubElement.GuitarTabEffects;
                this.slash = slashNoteHead;
                slashNoteHead.beat = this.container.beat;
                this.addNormal(slashNoteHead);
                beatEffects = slashNoteHead.beatEffects;
            } else {
                const tabNoteNumbers = new TabNoteChordGlyph(0, 0, isGrace);
                this.noteNumbers = tabNoteNumbers;
                tabNoteNumbers.beat = this.container.beat;
                for (const note of this.container.beat.notes) {
                    if (note.isVisible) {
                        this._createNoteGlyph(note);
                    }
                }
                this.addNormal(tabNoteNumbers);
                beatEffects = tabNoteNumbers.beatEffects;
            }

            //
            // Tremolo Picking
            if (this.container.beat.isTremolo && !beatEffects.has('tremolo')) {
                const glyph = new TremoloPickingGlyph(0, 0, this.container.beat.tremoloPicking!);
                glyph.offsetY = this.renderer.smuflMetrics.glyphTop.get(glyph.symbol)!;
                beatEffects.set('tremolo', glyph);
                centeredEffectGlyphs.push(glyph);
            }

            //
            // Note dots
            //
            if (this.container.beat.dots > 0 && tabRenderer.rhythmMode !== TabRhythmMode.Hidden) {
                const y: number = this.getNoteY(this.container.beat.maxNote!, NoteYPosition.BottomWithStem);

                for (let i: number = 0; i < this.container.beat.dots; i++) {
                    this.addEffect(new AugmentationDotGlyph(0, y));
                }
            }

            //
            // Staccato
            //
            // BandPlayer patch: 표준 오선보(ScoreBeatGlyph)에는 스타카토 렌더링이 있지만
            // 타브 경로에는 누락되어 있어, MusicXML 의 <staccato> 가 타브 뷰에서 보이지 않았다.
            // 표준 오선보와 동일하게 ArticStaccatoAboveGlyph 를 beatEffects 에 등록한다.
            if (this.container.beat.notes.some(n => n.isStaccato) && !beatEffects.has('Staccato')) {
                beatEffects.set('Staccato', new ArticStaccatoAboveGlyph(0, 0));
            }

            // BandPlayer patch: TAB 전용 보기 모드에서만 오선보(ScoreBeatGlyph) 규칙대로
            // 악센트/강한 악센트/테뉴토를 표시한다(Default 모드 회귀 0).
            // 동일 beat 에 여러 note 가 있어도 글리프는 1개만 생성하고, beatEffects 스택에
            // 등록해 스타카토·프렛 숫자와 수직으로 분리한다.
            if (
                isTabOnlyRendering(this.renderer) &&
                isTabOnlyRepresentativeStaff(this.renderer.bar.staff)
            ) {
                const accNote = this.container.beat.notes.find(n => n.accentuated !== AccentuationType.None);
                if (accNote) {
                    const key =
                        accNote.accentuated === AccentuationType.Normal
                            ? 'Accent'
                            : accNote.accentuated === AccentuationType.Heavy
                              ? 'HAccent'
                              : 'Tenuto';
                    if (!beatEffects.has(key)) {
                        beatEffects.set(key, new AccentuationGlyph(0, 0, accNote));
                    }
                }
            }
        } else {
            const line = Math.floor((this.renderer.bar.staff.tuning.length - 1) / 2);
            const y: number = tabRenderer.getLineY(line);
            const restGlyph = new TabRestGlyph(0, y, tabRenderer.showRests, this.container.beat.duration);
            this.restGlyph = restGlyph;
            restGlyph.beat = this.container.beat;
            this.addNormal(restGlyph);
            //
            // Note dots
            //
            if (this.container.beat.dots > 0 && tabRenderer.showRests) {
                for (let i: number = 0; i < this.container.beat.dots; i++) {
                    this.addEffect(new AugmentationDotGlyph(0, y));
                }
            }
        }
        // left to right layout
        if (this.isEmpty) {
            return;
        }
        let w: number = 0;
        for (let i: number = 0, j: number = this.glyphs!.length; i < j; i++) {
            const g: Glyph = this.glyphs![i];
            g.x = w;
            g.renderer = this.renderer;
            g.doLayout();
            w += g.width;
        }
        this.width = w;
        this.computedWidth = w;
        if (this.container.beat.isEmpty) {
            this.onTimeX = this.width / 2;
        } else if (this.restGlyph) {
            this.onTimeX = this.restGlyph!.x + this.restGlyph!.width / 2;
        } else if (this.noteNumbers) {
            this.onTimeX = this.noteNumbers!.x + this.noteNumbers!.noteStringWidth / 2;
        } else if (this.slash) {
            this.onTimeX = this.slash!.x + this.slash!.width / 2;
        }
        this.middleX = this.onTimeX;
        this.stemX = this.middleX;

        for (const g of centeredEffectGlyphs) {
            g.x = this.onTimeX;
        }
    }

    private _createNoteGlyph(n: Note): void {
        const tr: TabBarRenderer = this.renderer as TabBarRenderer;
        const noteNumberGlyph: NoteNumberGlyph = new NoteNumberGlyph(0, 0, n);
        const l: number = tr.getNoteLine(n);
        noteNumberGlyph.y = tr.getLineY(l);
        noteNumberGlyph.renderer = this.renderer;
        noteNumberGlyph.doLayout();
        this.noteNumbers!.addNoteGlyph(noteNumberGlyph, n);
        const topY = noteNumberGlyph.getBoundingBoxTop();
        const bottomY = noteNumberGlyph.getBoundingBoxBottom();

        this.renderer.collisionHelper.reserveBeatSlot(this.container.beat, topY, bottomY);

        const minString = tr.minString;
        const maxString = tr.maxString;
        if (Number.isNaN(minString) || minString < n.string) {
            tr.minString = l;
        }
        if (Number.isNaN(maxString) || maxString > n.string) {
            tr.maxString = l;
        }
    }
}
