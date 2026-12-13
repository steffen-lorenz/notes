/** Normalisierter Artikelname für die Lerntabelle (klein, ohne Mengenangabe).
 *  Muss identisch zu normalizeKey() in supabase/functions/ai/index.ts sein. */
export function normalizeKey(text: string) {
  return text
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(
      /^\s*(ca\.?\s*)?\d+([.,]\d+)?\s*(x|×|stk\.?|stück|g|gr|kg|ml|l|liter|pck\.?|packung(en)?|dose(n)?|flasche(n)?|bund|becher|glas|gläser|tüte(n)?)?\.?\s+/i,
      '',
    )
    .replace(/\s+\d+([.,]\d+)?\s*(x|×|stk\.?|stück|g|gr|kg|ml|l|liter)?\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
}
