import { isRichTextEmpty } from '../../shared/richTextEmpty.js'
// @ts-check
import { definitionStyles } from '../shared/definitionStyles.js'
import { setSanitizedHtml } from '../../plugin-kit/index.js'
import { tableDataSchema } from '../../shared/blockSchemas/table.js'
import { tableFieldKey } from '../../shared/tableFieldKey.js'
import { acceptsTextPayload, richTextFromPayload } from '../shared/textConversion.js'
import { createTextSelectionSlice } from '../shared/textSelectionSlice.js'

const editorStyles=new URL('./table.css',import.meta.url).href
const ICON='<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14z"/><path d="M3 10h18"/><path d="M10 3v18"/></svg>'
const ICON_ROW_ADD='<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1z"/><path d="M12 15v4"/><path d="M10 17h4"/></svg>'
const ICON_ROW_DEL='<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1z"/><path d="M10 17h4"/></svg>'
const ICON_COL_ADD='<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 4v16a1 1 0 0 0 1 1h4a1 1 0 0 0 1-1V4a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z"/><path d="M17 10v4"/><path d="M15 12h4"/></svg>'
const ICON_COL_DEL='<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 4v16a1 1 0 0 0 1 1h4a1 1 0 0 0 1-1V4a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1z"/><path d="M15 12h4"/></svg>'
const ICON_HEADER='<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5z"/><path d="M3 10h18"/><path d="M10 3v7"/></svg>'

function cloneData(data){
  return {
    withHeadings:data.withHeadings,
    rows:data.rows.map(row=>({id:row.id,cells:row.cells.map(cell=>({...cell}))})),
  }
}

function exportText(data){
  return data.rows.map(row=>row.cells.map(cell=>cell.text).filter(Boolean).join(' — ')).filter(Boolean).join('<br>')
}

/**
 * Create the immutable Table v2 definition with stable row and cell identities.
 * @param {{injectStyles?: boolean, css?: string}} [config]
 * @returns {import('../../plugin-kit/types').BlockPluginDefinition<{withHeadings:boolean,rows:Array<{id:string,cells:Array<{id:string,text:string}>}>}>}
 */
export function createTablePlugin(config = {}) {
  /** @type {import('../../plugin-kit/types').BlockCapabilities<{withHeadings:boolean,rows:Array<{id:string,cells:Array<{id:string,text:string}>}>}>} */
  const capabilities=Object.freeze({
    selectionSlice:createTextSelectionSlice(tableDataSchema,true),
    formatting:Object.freeze({inlineTools:true}),
    empty:Object.freeze({isEmpty:(data,context)=>data.rows.every(row=>row.cells.every(cell=>isRichTextEmpty(cell.text,context)))}),
    shortcuts:Object.freeze(/** @type {import('../../plugin-kit/types').ShortcutCapability<any>} */ ({
      handle(input,data,context){
        if(input.key==='Enter'&&!input.shiftKey){
          // The nullable shortcut contract rejects a stale/foreign field.
          if(!context.splitField(input.fieldKey,input.selection))return null
          // The existing native line-break owner replaces the logical range
          // inside its formatting wrappers and preserves atomic inline refs.
          // Joining split HTML here would move the caret outside those marks.
          return {kind:'native'}
        }
        if(input.key==='Enter')return {kind:'native'}
        if(input.key!=='Tab')return null
        const fieldKey=input.fieldKey
        if(typeof fieldKey!=='string')return null
        // Escaped row prefixes cannot overlap. Locate only the addressed row
        // and its cells; do not allocate a key for every cell on each Tab.
        const rowIndex=data.rows.findIndex(row=>fieldKey.startsWith(tableFieldKey(row.id,'')))
        if(rowIndex<0)return null
        const sourceRow=data.rows[rowIndex]
        const columnIndex=sourceRow.cells.findIndex(cell=>tableFieldKey(sourceRow.id,cell.id)===fieldKey)
        if(columnIndex<0)return null
        const step=input.shiftKey?-1:1
        let nextRow=rowIndex,nextColumn=columnIndex+step
        while(nextRow>=0&&nextRow<data.rows.length){
          const row=data.rows[nextRow],cell=row.cells[nextColumn]
          if(cell)return {kind:'focus',target:{fieldKey:tableFieldKey(row.id,cell.id),offset:input.shiftKey?'end':'start'}}
          nextRow+=step
          nextColumn=step===1?0:(data.rows[nextRow]?.cells.length??0)-1
        }
        return null
      },
    })),
    conversion:Object.freeze({
      selectionMode:'single',
      export(data){return {kind:'rich-text',data:{text:exportText(data)}}},
      canImport:acceptsTextPayload,
      import(payload){
        return {withHeadings:false,rows:[{id:'row-0',cells:[{id:'cell-0-0',text:richTextFromPayload(payload)}]}]}
      },
    }),
    clipboard:Object.freeze({
      slice(data,context){
        let minRow=Infinity,maxRow=-1,minColumn=Infinity,maxColumn=-1
        // Capture each field once while building the residual grid. Compute
        // bounds incrementally: spreading large hit arrays into Math.min/max
        // can exceed the engine's argument limit for otherwise valid tables.
        /** @type {Map<number, Map<number, string>>} */
        const selected=new Map()
        const remainingRows=data.rows.map((row,rowIndex)=>({
          ...row,
          cells:row.cells.map((cell,columnIndex)=>{
            const field=context.field(tableFieldKey(row.id,cell.id))
            if(!field)return {...cell}
            minRow=Math.min(minRow,rowIndex)
            maxRow=Math.max(maxRow,rowIndex)
            minColumn=Math.min(minColumn,columnIndex)
            maxColumn=Math.max(maxColumn,columnIndex)
            let rowSelection=selected.get(rowIndex)
            if(!rowSelection){rowSelection=new Map();selected.set(rowIndex,rowSelection)}
            rowSelection.set(columnIndex,field.selected??'')
            return {...cell,text:field.whole?'':field.before+field.after}
          }),
        }))
        if(maxRow===-1)throw new Error('Table clipboard selection is empty')
        const selectedRows=[]
        for(let rowIndex=minRow;rowIndex<=maxRow;rowIndex++){
          const sourceRow=data.rows[rowIndex],rowSelection=selected.get(rowIndex)
          selectedRows.push({
            id:sourceRow.id,
            cells:sourceRow.cells.slice(minColumn,maxColumn+1).map((cell,offset)=>({
              ...cell,text:rowSelection?.get(minColumn+offset)??'',
            })),
          })
        }
        return {
          parts:[{kind:/** @type {'local-block'} */ ('local-block'),data:{
            withHeadings:data.withHeadings&&minRow===0,
            rows:selectedRows,
          }}],
          remaining:{withHeadings:data.withHeadings,rows:remainingRows},
          focus:null,
        }
      },
    }),
    settings:Object.freeze({
      kind:/** @type {'actions'} */('actions'),
      actions(data){
        const width=data.rows[0]?.cells.length??1
        return [
          Object.freeze({id:'header',label:Object.freeze({key:'toggleHeader',fallback:'Toggle header'}),icon:ICON_HEADER,active:data.withHeadings}),
          Object.freeze({id:'row-add',label:Object.freeze({key:'addRow',fallback:'Add row'}),icon:ICON_ROW_ADD}),
          Object.freeze({id:'row-del',label:Object.freeze({key:'deleteRow',fallback:'Delete row'}),icon:ICON_ROW_DEL,disabled:data.rows.length<=1}),
          Object.freeze({id:'col-add',label:Object.freeze({key:'addColumn',fallback:'Add column'}),icon:ICON_COL_ADD}),
          Object.freeze({id:'col-del',label:Object.freeze({key:'deleteColumn',fallback:'Delete column'}),icon:ICON_COL_DEL,disabled:width<=1}),
        ]
      },
      apply(data,actionId,context){
        const next=cloneData(data)
        switch(actionId){
          case 'header':
            next.withHeadings=!next.withHeadings
            return next
          case 'row-add':{
            const width=next.rows[0]?.cells.length??1
            next.rows.push({
              id:context.createId('row'),
              cells:Array.from({length:width},()=>({id:context.createId('cell'),text:''})),
            })
            return next
          }
          case 'row-del':
            if(next.rows.length>1)next.rows.pop()
            return next
          case 'col-add':
            for(const row of next.rows)row.cells.push({id:context.createId('cell'),text:''})
            return next
          case 'col-del':
            if((next.rows[0]?.cells.length??0)>1){
              for(const row of next.rows)row.cells.pop()
            }
            return next
          default:
            throw new RangeError(`Unknown table setting: ${actionId}`)
        }
      },
    }),
    htmlImport:Object.freeze({
      matchesRoot(element){return element.tagName==='TABLE'},
      importRoot(table,context){
        const rowElements=[.../** @type {HTMLTableElement} */(table).rows]
        const rows=rowElements.map(row=>({
          id:context.createId('row'),
          cells:[...row.querySelectorAll(':scope > th, :scope > td')].map(cell=>({
            id:context.createId('cell'),
            text:context.serializeRichText(cell),
          })),
        })).filter(row=>row.cells.length>0)
        if(rows.length===0)throw new TypeError('Imported table must contain rows')
        const width=rows[0].cells.length
        if(width===0||rows.some(row=>row.cells.length!==width)){
          throw new TypeError('Imported table rows must have equal non-zero width')
        }
        // Empty leading <tr> elements do not become canonical rows.
        // Inspect the first imported row, as v1 does, not the first HTML row.
        const firstContentRow=rowElements.find(row=>row.querySelectorAll(':scope > th, :scope > td').length>0)
        const withHeadings=!!firstContentRow&&[...firstContentRow.children].some(cell=>cell.tagName==='TH')
        return {withHeadings,rows}
      },
    }),
  })

  return Object.freeze({
    type:'table',
    label:Object.freeze({key:'title',fallback:'Table'}),
    icon:ICON,
    styles: definitionStyles(config, [editorStyles]),
    schema:tableDataSchema,
    capabilities,
    setup(){
      let destroyed=false
      return {
        create(initial,context){
          if(destroyed)throw new Error('Table runtime is destroyed')
          const document=context.ownerDocument
          const wrapper=document.createElement('div')
          wrapper.className='oe-table-wrapper'
          const table=document.createElement('table')
          table.className='oe-table'
          wrapper.appendChild(table)

          let data=cloneData(initial)
          let readOnly=context.isReadOnly()
          let instanceDestroyed=false
          const rows=new Map()
          const cells=new Map()
          const cellKey=tableFieldKey
          const emptyFields=Object.freeze([])
          /** @type {ReadonlyArray<import('../../plugin-kit/types').EditableField>} */
          let fields=emptyFields

          const createRow=rowData=>{
            const row=document.createElement('tr')
            row.dataset.rowId=rowData.id
            rows.set(rowData.id,row)
            return row
          }
          const createCell=(rowData,cellData,rowIndex)=>{
            const tag=data.withHeadings&&rowIndex===0?'th':'td'
            const cell=document.createElement(tag)
            cell.className='oe-table__cell'
            cell.dataset.cellId=cellData.id
            cell.dataset.rowId=rowData.id
            cell.contentEditable=readOnly?'false':'true'
            if(cellData.text)setSanitizedHtml(cell,cellData.text)
            cells.set(cellKey(rowData.id,cellData.id),cell)
            return cell
          }

          const ensureCellTag=(rowData,cellData,rowIndex)=>{
            let cell=cells.get(cellKey(rowData.id,cellData.id))
            const desired=data.withHeadings&&rowIndex===0?'TH':'TD'
            if(cell&&cell.tagName!==desired){
              const replacement=document.createElement(desired.toLowerCase())
              replacement.className='oe-table__cell'
              replacement.dataset.cellId=cellData.id
              replacement.dataset.rowId=rowData.id
              replacement.contentEditable=readOnly?'false':'true'
              while(cell.firstChild)replacement.appendChild(cell.firstChild)
              cell.replaceWith(replacement)
              cells.set(cellKey(rowData.id,cellData.id),replacement)
              cell=replacement
            }
            return cell
          }

          const reconcile=(next,previousCanonical)=>{
            const previousText=new Map((previousCanonical?.rows??[]).flatMap(row=>
              row.cells.map(cell=>[cellKey(row.id,cell.id),cell.text])))
            data=cloneData(next)
            const headings=String(data.withHeadings)
            if(wrapper.dataset.headings!==headings)wrapper.dataset.headings=headings
            const editable=readOnly?'false':'true'
            const liveRows=new Set()
            const liveCells=new Set()
            let fieldIndex=0
            /** @type {Array<import('../../plugin-kit/types').EditableField> | null} */
            let nextFields=null
            data.rows.forEach((rowData,rowIndex)=>{
              liveRows.add(rowData.id)
              const row=rows.get(rowData.id)??createRow(rowData)
              // Keep existing rows connected when their order is unchanged.
              if(table.children[rowIndex]!==row)table.insertBefore(row,table.children[rowIndex]??null)
              rowData.cells.forEach((cellData,columnIndex)=>{
                const key=cellKey(rowData.id,cellData.id)
                liveCells.add(key)
                let cell=cells.get(key)??createCell(rowData,cellData,rowIndex)
                // Header cells are positional, not owned by a row identity.
                // Reconcile tags on every update: insertion, deletion and
                // reordering can change the first row without toggling the flag.
                cell=ensureCellTag(rowData,cellData,rowIndex)??cell
                // Setting even the same reflected attribute queues a DOM mutation.
                // Preserve unchanged hosts without notifying observers on every edit.
                if(cell.contentEditable!==editable)cell.contentEditable=editable
                // Hydrated inline roots spell authored placeholders differently.
                // A sibling with unchanged canonical text already owns its live
                // children; rewriting it would retire its widgets and range.
                if(previousText.get(key)!==cellData.text
                  &&cell.innerHTML!==cellData.text){
                  if(cellData.text)setSanitizedHtml(cell,cellData.text)
                  else cell.textContent=''
                }
                // Reparenting an unchanged focused TD/TH collapses the caret.
                if(row.children[columnIndex]!==cell)row.insertBefore(cell,row.children[columnIndex]??null)
                // Descriptors depend only on ordered keys and exact hosts.
                // Reuse this immutable list between updates; core still checks
                // every returned host's current ownership on each discovery.
                const previous=fields[fieldIndex]
                const same=previous?.key===key&&previous.element===cell
                if(!same)nextFields??=fields.slice(0,fieldIndex)
                if(nextFields)nextFields.push(same?previous:Object.freeze({
                  key,element:cell,mode:/** @type {'rich-text'} */('rich-text'),
                }))
                fieldIndex++
              })
            })
            for(const [id,cell] of cells){
              if(liveCells.has(id))continue
              cell.remove()
              cells.delete(id)
            }
            for(const [id,row] of rows){
              if(liveRows.has(id))continue
              row.remove()
              rows.delete(id)
            }
            if(nextFields)fields=Object.freeze(nextFields)
            else if(fields.length!==fieldIndex)fields=Object.freeze(fields.slice(0,fieldIndex))
          }

          reconcile(data)
          return {
            element:wrapper,
            read:()=>({
              withHeadings:data.withHeadings,
              rows:data.rows.map(row=>({
                id:row.id,
                cells:row.cells.map(cell=>({
                  id:cell.id,
                  text:cells.get(cellKey(row.id,cell.id))?.innerHTML.trim()??cell.text,
                })),
              })),
            }),
            update(next,previousCanonical){if(!instanceDestroyed)reconcile(next,previousCanonical)},
            editableFields:()=>fields,
            setReadOnly(value){
              readOnly=value
              const editable=value?'false':'true'
              for(const cell of cells.values())if(cell.contentEditable!==editable)cell.contentEditable=editable
            },
            focus(target){
              if(instanceDestroyed||readOnly)return
              const firstRow=data.rows[0]
              const first=firstRow?.cells[0]
              const key=target?.fieldKey!==undefined?target.fieldKey:
                firstRow&&first?cellKey(firstRow.id,first.id):undefined
              const cell=cells.get(key)
              if(!cell)return
              const {rowId,cellId}=cell.dataset
              // Attributes are lookup hints, never new ownership. A retained
              // host must still follow its original row/table/instance path.
              if(typeof rowId!=='string'||typeof cellId!=='string'
                ||cellKey(rowId,cellId)!==key)return
              const row=rows.get(rowId)
              if(!row||cell.parentNode!==row||row.parentNode!==table
                ||table.parentNode!==wrapper)return
              cell.focus()
            },
            destroy(){instanceDestroyed=true;rows.clear();cells.clear();fields=emptyFields},
          }
        },
        destroy(){destroyed=true},
      }
    },
  })
}
