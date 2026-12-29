import { describe, expect, it } from 'vitest';
import { splitTabOnlyWords } from '@coderline/alphatab/rendering/glyphs/TabOnlyTextEffects';
import { TAB_ONLY_WORDS_BOTTOM, TAB_ONLY_WORDS_TOP } from '@coderline/alphatab/rendering/glyphs/TabOnlyWordsCatalog';

describe('TabOnlyWordsCatalog v2', () => {
    it('멀티라인 H\\n사랑해 를 분리한다', () => {
        expect(splitTabOnlyWords('H\n사랑해')).toEqual({ top: ['H'], bottom: ['사랑해'] });
    });

    it('검수 반영: Eb 하프다운 튜닝 · 드럼 은 TOP', () => {
        expect(TAB_ONLY_WORDS_TOP.has('Eb 하프다운 튜닝')).toBe(true);
        expect(TAB_ONLY_WORDS_BOTTOM.has('Eb 하프다운 튜닝')).toBe(false);
        expect(TAB_ONLY_WORDS_TOP.has('드럼')).toBe(true);
        expect(TAB_ONLY_WORDS_BOTTOM.has('드럼')).toBe(false);
    });

    it('단독 - 는 가사(하단) 로 유지', () => {
        expect(splitTabOnlyWords('-')).toEqual({ top: [], bottom: ['-'] });
    });

    it('미등록 신규 문자열 규칙', () => {
        expect(splitTabOnlyWords('rit.').top).toEqual(['rit.']);
        expect(splitTabOnlyWords('Tuning: Drop C').top.length).toBe(1);
        expect(splitTabOnlyWords('x7').top).toEqual(['x7']);
        expect(splitTabOnlyWords('/A').top).toEqual(['/A']);
        expect(splitTabOnlyWords('I am a rockstar').bottom).toEqual(['I am a rockstar']);
        expect(splitTabOnlyWords('사랑해').bottom).toEqual(['사랑해']);
        expect(splitTabOnlyWords('P.M.').top).toEqual(['P.M.']);
        // Turn C: 한글 연주 지시어 단독/괄호 → TOP (가사 오분류 방지)
        expect(splitTabOnlyWords('드럼').top).toEqual(['드럼']);
        expect(splitTabOnlyWords('(솔로)').top).toEqual(['(솔로)']);
        expect(splitTabOnlyWords('낮은 D').top).toEqual(['낮은 D']);
    });

    it('TOP/BOTTOM 교집합 0', () => {
        const both: string[] = [];
        for (const t of TAB_ONLY_WORDS_TOP) {
            if (TAB_ONLY_WORDS_BOTTOM.has(t)) {
                both.push(t);
            }
        }
        expect(both).toEqual([]);
    });
});
