export type ChecklistAnswer = boolean | string | null
type ChecklistField = {
  type: string
  title: string
  options: string[]
  includes?: { index: number; value: string }
  invalid?: boolean
}
export function checklistFields(items: string): ChecklistField[] {
  return items.split('\n').map(line => {
    let field = line
    let includes: ChecklistField['includes']
    if (/^when\s*\|/i.test(line)) {
      const conditional = /^when\s*\|\s*(\d{1,2})\s*\|\s*([^|]+)\|\s*(.+)$/i.exec(line)
      if (!conditional) return { type: 'check', title: line, options: [], invalid: true }
      includes = { index: Number(conditional[1]) - 1, value: conditional[2].trim() }
      field = conditional[3]
    }
    const match = /^(check|text|number|choice|before|after)\s*\|\s*(.*)$/i.exec(field)
    if (!match) return { type: 'check', title: field, options: [], includes }
    const [title, ...options] = match[2].split('|').map(part => part.trim())
    return { type: match[1].toLowerCase(), title, options, includes }
  })
}

export function validChecklistField(field: ChecklistField, index: number, fields: ChecklistField[]) {
  if (field.invalid || !field.title) return false
  if (field.type === 'choice' && (field.options.length < 2 || field.options.length > 10 ||
    !field.options.every(Boolean) || new Set(field.options).size !== field.options.length)) return false
  if (!field.includes) return true
  const previous = fields[field.includes.index]
  return field.includes.index >= 0 && field.includes.index < index && previous?.type === 'choice' && previous.options.includes(field.includes.value)
}
export const isChecklistCheckbox = (type: string) => ['check', 'before', 'after'].includes(type)

export function checklistVisibility(fields: ChecklistField[], answers: unknown[]) {
  const visible: boolean[] = []
  fields.forEach((field, index) => {
    const condition = field.includes
    visible[index] = !condition || (condition.index < index && !!visible[condition.index] && answers[condition.index] === condition.value)
  })
  return visible
}
export function checklistAnswers(fields: ChecklistField[], form: FormData): ChecklistAnswer[] {
  const values = fields.map((field, index) => {
    const value = form.get('answer-' + index)
    return isChecklistCheckbox(field.type) ? value === 'on' : String(value ?? '')
  })
  const visible = checklistVisibility(fields, values)
  return values.map((value, index) => visible[index] ? value : null)
}
