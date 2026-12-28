// The app's icons, all from lucide-react. Names are kept so call sites read
// the same; the size comes from the className (`size-4` by default).
import {
  ArrowDown,
  ArrowUp,
  ChevronDown as LucideChevronDown,
  ChevronRight as LucideChevronRight,
  ChevronsDownUp as LucideChevronsDownUp,
  ChevronsUpDown as LucideChevronsUpDown,
  CodeXml,
  Coins,
  GitBranch,
  LoaderCircle,
  TriangleAlert,
  Columns2,
  Copy,
  Ellipsis,
  FileText,
  Folder,
  FolderDot,
  FolderOpen,
  FolderPlus,
  FolderRoot,
  MinusCircle,
  Plus,
  Search,
  SquarePen,
  SquareArrowOutUpRight,
  Star,
  StarOff,
  Trash2,
  Type,
  X,
} from "lucide-react";
import type { ComponentType } from "react";

type P = { className?: string };

function icon(Glyph: ComponentType<{ className?: string; "aria-hidden"?: boolean }>) {
  return ({ className = "size-4" }: P) => <Glyph className={className} aria-hidden />;
}

export const ChevronRight = icon(LucideChevronRight);
export const ChevronDown = icon(LucideChevronDown);
export const ChevronsUpDown = icon(LucideChevronsUpDown);
export const ChevronsDownUp = icon(LucideChevronsDownUp);
export const SquarePenIcon = icon(SquarePen);
export const FolderIcon = icon(Folder);
export const FolderOpenIcon = icon(FolderOpen);
export const FolderDotIcon = icon(FolderDot);
export const FolderRootIcon = icon(FolderRoot);
export const FolderPlusIcon = icon(FolderPlus);
export const ArrowUpIcon = icon(ArrowUp);
export const ArrowDownIcon = icon(ArrowDown);
export const MinusCircleIcon = icon(MinusCircle);
export const FileTextIcon = icon(FileText);
export const PlusIcon = icon(Plus);
export const SearchGlyph = icon(Search);
export const EllipsisIcon = icon(Ellipsis);
export const TrashGlyph = icon(Trash2);
export const TypeIcon = icon(Type);
export const CopyIcon = icon(Copy);
export const CodeXmlIcon = icon(CodeXml);
export const Columns2Icon = icon(Columns2);
export const XIcon = icon(X);
export const RevealGlyph = icon(SquareArrowOutUpRight);
export const CoinsIcon = icon(Coins);
export const GitBranchIcon = icon(GitBranch);
export const WarningIcon = icon(TriangleAlert);
export const StarIcon = icon(Star);
export const StarOffIcon = icon(StarOff);
export const LoaderIcon = icon(LoaderCircle);
