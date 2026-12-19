/** Where a post's saved copy lives, in plain words. The Sheet is never named: it is not part of daily use. */
export type ContentStoreName = 'Content Studio' | 'database';
export const storeName = (store: ContentStoreName): string => (store === 'database' ? 'the database' : 'Content Studio');
