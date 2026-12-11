-- Optional emoji per category, shown in front of its name so a category is
-- easier to spot in pickers and lists. NULL means no emoji. The API accepts
-- one emoji grapheme only (backend/src/domain/categories/emoji.ts); the
-- length cap is a backstop, sized for ZWJ sequences like 👨‍👩‍👧‍👦.

ALTER TABLE categories ADD COLUMN IF NOT EXISTS emoji varchar(32);
