'use client'

import { useState } from 'react'
import type { Entry } from '../lib/catalog'

export default function PurchaseLineInputs({ stock }: { stock: Entry[] }) {
  const [keys, setKeys] = useState<number[]>([])
  const [next, setNext] = useState(0)
  return <div className="form">
    {keys.map((key, index) => <fieldset className="purchase-line" key={key}>
      <legend>Additional line {index + 2}</legend>
      <label>Supply<select name="lineItem" required defaultValue=""><option value="">Select supply</option>{stock.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
      <label>Quantity<input name="lineQuantity" type="number" min={1} max={9_999_999} required /></label>
      <label>Unit cost (QAR)<input name="lineUnitCost" inputMode="decimal" required /></label>
      <button type="button" className="button secondary" onClick={() => setKeys(items => items.filter(item => item !== key))}>Remove line</button>
    </fieldset>)}
    <button type="button" className="button secondary" disabled={keys.length >= 19} onClick={() => { setKeys(items => [...items, next]); setNext(value => value + 1) }}>Add purchase line</button>
  </div>
}
