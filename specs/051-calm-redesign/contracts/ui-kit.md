# UI contract: shared primitives (frontend/src/components/common)

Every page in the app MUST be built from these. Props are the contract; styling comes only from tokens.

## Page
```tsx
<Page title="Inbox" purpose?="Updates about your jobs from email." action?={<Button/>}
      width?="read" | "full" info?={<InfoBubble/>}>
```
- On computer: the h1 uses `text-page`. On phone, the title moves to the TopBar and the action goes into the TopBar slot.
- `read` = max-w page-read and is the default; `full` is for boards and lists with a sidebar.
- There is at most one `action`, and it is the screen's only filled button.

## Section
```tsx
<Section title="Needs you" count?={3} action?={<Button variant="ghost"/>} folded?={boolean}>
```
- The heading uses `text-section` in the foreground colour. There is no uppercase and no helper paragraph; use `info` for ⓘ.
- `folded` renders a disclosure showing the count.

## Row / RowList
```tsx
<RowList>   // one Card, hairline dividers between rows
  <Row icon? title sub? value? action? onClick? href? menu?={<ActionMenu/>} tone?="default|success|warning|info|destructive" />
</RowList>
```
- Minimum height is 44px on phone and 40px on computer.
- Long title or sub-line text is clamped to one line; the full text shows on tap (`title` attribute plus expand).
- `onClick`/`href` make the whole row the target, and action buttons stop propagation.

## SettingRow
```tsx
<SettingRow label hint? control={<Switch/>|<Select/>|<SegmentedControl/>} status="idle|saving|saved|error" error? />
```
- Instant save. While `saved` it shows "Saved ✓" for 2s; on `error` it shows the message and the caller rolls the value back.
- Paired with the `useInstantSetting(queryKey, mutate)` hook, which does the optimistic update, rollback and status.

## SaveBar
```tsx
const form = useSaveForm({ initial, save }); // dirty, saving, error, reset
<SaveBar form={form} />   // appears only when dirty: "Save changes" (primary) · "Discard"
```
- Fixed above the phone tab bar and sticky at the bottom of the content column on computer.
- Blocks navigation while dirty (react-router `useBlocker` plus `beforeunload`) with "Leave without saving?".
- On error, it keeps the values and shows the message in the bar.

## StatusChip
```tsx
<StatusChip tone="success|warning|info|destructive|neutral" | stage="applied|…">Interview</StatusChip>
```

## ActionMenu
```tsx
<ActionMenu label="Folder options" items={[{label:"Rename", onSelect}, {label:"Delete", destructive:true, onSelect}]} />
```
- The ⋯ trigger is always visible: 44px on phone, 32px on computer.

## EmptyState (restyled, same API)
- The title says what this place is, the line says why it's empty, and there is one action.

## Button (restyled, same API)
- No shadow; radius `--radius`; variants default|outline|ghost|link|destructive kept. Phone height ≥44px comes from the primitive, so call sites no longer add `pointer-coarse:h-11`.
