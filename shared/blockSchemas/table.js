// @ts-check
import { createVersionedDataSchema } from '../versionedDataSchema.js'
import { tableFieldKey } from '../tableFieldKey.js'
import { isRecord } from './helpers.js'

/** @import { TableData } from '../blockDataTypes.js' */
/** @type {ReturnType<typeof createVersionedDataSchema<Required<TableData>>>
 *   & ReturnType<typeof createVersionedDataSchema<TableData>>} */
export const tableDataSchema=createVersionedDataSchema({
  currentVersion:2,
  createDefault:()=>({
    withHeadings:false,
    rows:Array.from({length:3},(_,rowIndex)=>({
      id:`row-${rowIndex}`,
      cells:Array.from({length:3},(_,cellIndex)=>({id:`cell-${rowIndex}-${cellIndex}`,text:''})),
    })),
  }),
  /** @param {Record<string, unknown>} input @returns {Required<TableData>} */
  normalize(input){
    if(input?.withHeadings!==undefined&&typeof input.withHeadings!=='boolean'){
      throw new TypeError('Table withHeadings must be a boolean')
    }
    if(!Array.isArray(input?.rows)||input.rows.length===0)throw new TypeError('Table rows must be a non-empty array')
    if(Object.hasOwn(input,'content'))throw new TypeError('Table data must use rows without legacy content')
    const rowIds=new Set()
    /** @type {number | null} */
    let width=null
    const rows=input.rows.map(row=>{
      if(!isRecord(row))throw new TypeError('Table row must be an object')
      if(typeof row.id!=='string'||!row.id)throw new TypeError('Table row id must be a non-empty string')
      if(rowIds.has(row.id))throw new Error(`Duplicate table row id: ${row.id}`)
      rowIds.add(row.id)
      if(!Array.isArray(row.cells)||row.cells.length===0)throw new TypeError('Table cells must be a non-empty array')
      if(width===null)width=row.cells.length
      if(row.cells.length!==width)throw new TypeError('Table rows must have equal width')
      const cellIds=new Set()
      const cells=row.cells.map(cell=>{
        if(!isRecord(cell))throw new TypeError('Table cell must be an object')
        if(typeof cell.id!=='string'||!cell.id)throw new TypeError('Table cell id must be a non-empty string')
        if(cellIds.has(cell.id))throw new Error(`Duplicate table cell id in row ${row.id}: ${cell.id}`)
        cellIds.add(cell.id)
        if(typeof cell.text!=='string')throw new TypeError('Table cell text must be a string')
        return {id:cell.id,text:cell.text}
      })
      return {id:row.id,cells}
    })
    return {withHeadings:Boolean(input.withHeadings),rows}
  },
  mapRichText(data,transform){
    data.rows=data.rows.map(row=>({
      ...row,
      cells:row.cells.map(cell=>({
        ...cell,
        text:transform(cell.text,tableFieldKey(row.id,cell.id)),
      })),
    }))
  },
})
