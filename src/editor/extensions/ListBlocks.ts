import { ListItem } from "@tiptap/extension-list";

// CommonMark lets a list item start with any block: `- ### Heading`,
// `- ```code``` `, `- > quote`, `- | table |`, `- ***` or raw HTML. Tiptap's
// list items require a paragraph first, so the DOM parser drops the block out
// of the list (or keeps an empty bullet) and the next save loses the marker.
// Accepting any block keeps the item whole, and the serializer writes its
// marker in front of that block.
export const ListItemBlocks = ListItem.extend({
  content: "block+",
});
