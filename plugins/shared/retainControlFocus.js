/** Keep keyboard ownership when a plugin action replaces its focused button.
 * @template T
 * @param {HTMLElement} element Owning plugin wrapper.
 * @param {() => T} operation Synchronous document or view action.
 * @param {HTMLElement} [sourceControl] Native change source that can retain ownership across blur.
 * @param {() => void} [restoreFocus] Explicit focus for a control action when no successor took focus.
 * @returns {T} The action's result.
 */
export function retainControlFocus(element, operation, sourceControl, restoreFocus) {
  const document=element.ownerDocument
  const focused=document.activeElement
  const owned=focused&&element.contains(focused)&&!focused.closest(sourceControl
    ?'[contenteditable="true"]':'input,textarea,select,[contenteditable="true"]')
  const blurredSource=focused===document.body&&sourceControl?.isConnected
    &&sourceControl.ownerDocument===document&&element.contains(sourceControl)
    &&sourceControl.closest('input,textarea,select')===sourceControl
    &&!sourceControl.closest('[contenteditable="true"]')
  if(!owned&&!blurredSource&&!restoreFocus)return operation()
  let acquired=false
  let pending=false
  const onFocusIn=()=>{acquired=true}
  const release=()=>document.removeEventListener('focusin',onFocusIn,{capture:true})
  const canRestore=()=>{
    if(acquired||!element.isConnected)return false
    if(restoreFocus)return true
    const current=document.activeElement
    return blurredSource ? current===document.body : !element.contains(current)||current.closest('[hidden]')
  }
  document.addEventListener('focusin',onFocusIn,{capture:true})
  try{
    const result=operation()
    if(canRestore()){
      if(restoreFocus)restoreFocus()
      else if(blurredSource){
        // A task lets native change and focus navigation finish.
        const schedule=document.defaultView?.setTimeout?.bind(document.defaultView)??setTimeout
        schedule(()=>{
          try{
            if(canRestore())element.focus({preventScroll:true})
          }finally{release()}
        },0)
        pending=true
      }else element.focus({preventScroll:true})
    }
    return result
  }finally{
    if(!pending)release()
  }
}
