export function questionWithSelections(question, refs) {
  const selections = (refs || []).filter(ref => ref.type === 'selection' && ref.text)
  if (!selections.length) return question
  return [...selections.map(ref => ref.title + '\n' + ref.text.replace(/^/gm, '> ')), question].join('\n\n')
}
