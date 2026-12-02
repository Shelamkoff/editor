// @ts-check
import { invokeObserver } from '../shared/invokeObserver.js'
import { synchronousResult } from '../shared/synchronousResult.js'

export class InlinePopupHost {
  #root
  #document
  #view
  #isReadOnly
  #popup=null
  #anchor=null
  #measureAnchor=null
  #cleanup=null
  #outside=null
  #observer=null
  #positionController=null
  #naturalHeight=0
  #generation=0
  #destroyed=false
  #observe
  #presentation=null

  constructor({root,isReadOnly=()=>false,observe=operation=>operation()}){
    if(!root?.ownerDocument)throw new TypeError('InlinePopupHost requires an editor root')
    this.#root=root
    this.#document=root.ownerDocument
    this.#view=this.#document.defaultView
    this.#isReadOnly=isReadOnly
    this.#observe=observe
  }

  showPopup(owner,anchor,content,cleanup,measureAnchor){
    const ElementCtor=this.#view?.HTMLElement
    const contentAvailable=()=>content.ownerDocument===this.#document
      &&content!==this.#root&&!content.contains(this.#root)
      &&!this.#root.contains(content)&&!content.isConnected&&!content.parentNode
    if(!ElementCtor||!(anchor instanceof ElementCtor)||!(content instanceof ElementCtor)
      ||anchor.ownerDocument!==this.#document
      ||!contentAvailable()
      ||(cleanup!==undefined&&typeof cleanup!=='function')){
      throw new TypeError('Popup requires owning-document HTML elements and optional cleanup function')
    }
    if(measureAnchor!==undefined&&typeof measureAnchor!=='function'){
      throw new TypeError('Popup anchor measurement must be a function')
    }
    const presentation={owner}
    const handle=Object.freeze({close:()=>{
      if(this.#presentation===presentation)this.hidePopup()
    }})
    if(this.#destroyed||this.#isReadOnly()||!this.#root.isConnected||!this.#root.contains(anchor)){
      this.#runCleanup(cleanup)
      return handle
    }
    // Read-only/owner probes are external callbacks. Revalidate the
    // caller-supplied detached node *before* retiring any active popup.
    if(!contentAvailable()){
      throw new TypeError('Popup requires owning-document HTML elements and optional cleanup function')
    }
    const generation=++this.#generation
    this.#hide()
    if(generation!==this.#generation||this.#destroyed||this.#isReadOnly()||!this.#root.isConnected||!this.#root.contains(anchor)){
      this.#runCleanup(cleanup)
      return handle
    }
    // The displaced popup's cleanup can synchronously adopt a new
    // candidate. Never steal it from the successor application owner.
    if(!contentAvailable()){
      throw new TypeError('Popup requires owning-document HTML elements and optional cleanup function')
    }

    const popup=this.#document.createElement('div')
    let claimed=false
    try {
      popup.className='oe-ip-popup'
      popup.appendChild(content)
      if(content.parentNode!==popup||content.ownerDocument!==this.#document){
        throw new Error('Popup content ownership changed during mounting')
      }
      this.#root.appendChild(popup)
      // Custom-element connection callbacks can adopt the child or the
      // entire popup into another subtree while our host append runs.
      if(content.parentNode!==popup||content.ownerDocument!==this.#document){
        throw new Error('Popup content ownership changed during mounting')
      }
      if(popup.parentNode!==this.#root){
        throw new Error('Popup surface ownership changed during mounting')
      }
      // A custom-element callback can synchronously open a successor during
      // insertion. An older presentation must never reclaim its ownership.
      if(generation!==this.#generation||this.#destroyed||this.#isReadOnly()
        ||!this.#root.isConnected||!this.#root.contains(anchor)){
        if(popup.parentNode===this.#root)popup.remove()
        this.#runCleanup(cleanup)
        return handle
      }
      if(content.parentNode!==popup||content.ownerDocument!==this.#document
        ||popup.parentNode!==this.#root){
        throw new Error('Popup content ownership changed during mounting')
      }

      this.#popup=popup
      this.#anchor=anchor
      this.#measureAnchor=measureAnchor??null
      this.#cleanup=cleanup??null
      this.#presentation=presentation
      claimed=true
      // A transformed or contained ancestor can make a fixed box use its
      // coordinates. The top layer restores viewport placement while keeping
      // the surface in the editor's DOM for theme and interaction ownership.
      if(popup.offsetParent&&typeof popup.showPopover==='function'&&this.#view?.getComputedStyle(popup).position==='fixed'){
        popup.setAttribute('popover','manual')
        popup.showPopover()
        if(this.#presentation!==presentation)return handle
        if(popup.parentNode!==this.#root||content.parentNode!==popup){
          throw new Error('Popup content ownership changed during presentation')
        }
        if(!popup.matches(':popover-open')){
          this.hidePopup()
          return handle
        }
      }
      this.#position()
      if(this.#presentation!==presentation)return handle

      const Ctor=this.#view?.AbortController??AbortController
      this.#positionController=new Ctor()
      const positionSignal=this.#positionController.signal
      /** @param {boolean} remeasure */
      const reposition=remeasure=>{
        if(this.#presentation!==presentation)return
        try{this.#position(remeasure)}
        catch(error){
          if(this.#presentation===presentation)this.hidePopup()
          console.warn('[InlinePopupHost] Failed to position popup:',error)
        }
      }
      this.#view?.addEventListener('resize',()=>reposition(true),{signal:positionSignal})
      this.#view?.addEventListener('scroll',()=>reposition(false),{capture:true,passive:true,signal:positionSignal})

      const MutationObserverCtor=this.#view?.MutationObserver
      if(MutationObserverCtor){
        this.#observer=new MutationObserverCtor(()=>{
          if(this.#presentation!==presentation)return
          if(this.#anchor&&!this.#root.contains(this.#anchor))this.hidePopup()
          else reposition(true)
        })
        this.#observer.observe(this.#root,{childList:true,subtree:true})
      }

      queueMicrotask(()=>{
        if(this.#popup!==popup||this.#presentation!==presentation)return
        const outside=event=>{
          // A previously captured event may dispatch a listener even after
          // removal. This callback belongs only to the originating popup.
          if(this.#presentation!==presentation)return
          const target=event.target
          if(!(target instanceof (this.#view?.Node??Node)))return
          if(popup.contains(target)||anchor.contains(target))return
          this.hidePopup()
        }
        this.#outside=outside
        try{
          this.#document.addEventListener('mousedown',outside,true)
          // Handle an unusual synchronous reentry during listener registration.
          if(this.#presentation!==presentation)this.#document.removeEventListener('mousedown',outside,true)
        }catch(error){
          // Listener registration runs in a microtask outside showPopup's
          // synchronous rollback boundary. Retire this exact presentation.
          if(this.#presentation===presentation)this.hidePopup()
          console.warn('[InlinePopupHost] Failed to install outside handler:',error)
        }
      })
      return handle
    }catch(error){
      if(this.#presentation===presentation)this.hidePopup()
      else if(!claimed){
        // A host callback may already have transferred the surface to a
        // different owner. Never delete that owner's newly adopted DOM.
        if(popup.parentNode===this.#root){
          try{popup.remove()}catch{}
        }
        this.#runCleanup(cleanup)
      }
      throw error
    }
  }

  hidePopup(){
    this.#generation++
    this.#hide()
  }

  setReadOnly(value){
    if(value)this.hidePopup()
  }

  destroy(){
    if(this.#destroyed)return
    this.#destroyed=true
    this.hidePopup()
  }

  #position(remeasure=true){
    const popup=this.#popup,anchor=this.#anchor
    if(!popup||!anchor)return
    const presentation=this.#presentation
    const measureAnchor=this.#measureAnchor
    const margin=8,gap=4
    const measured=measureAnchor&&this.#observe(()=>synchronousResult(measureAnchor()))
    const {left,top,bottom}=measured??anchor.getBoundingClientRect()
    if(this.#presentation!==presentation)return
    const viewportWidth=Math.min(this.#view?.innerWidth??Infinity,this.#document.documentElement.clientWidth||Infinity)
    const viewportHeight=this.#view?.innerHeight??Infinity
    if(remeasure)popup.style.removeProperty('--oe-inline-popup-max-height')
    const maxWidth=Math.max(0,viewportWidth-margin*2)
    popup.style.maxWidth=maxWidth+'px'
    popup.style.left=margin+'px'
    if(remeasure)this.#naturalHeight=Math.max(popup.getBoundingClientRect().height,popup.scrollHeight)
    const naturalHeight=this.#naturalHeight
    const below=Math.max(0,viewportHeight-bottom-gap-margin)
    const above=Math.max(0,top-gap-margin)
    const down=below>=naturalHeight||below>=above
    const viewportSpace=Math.max(0,viewportHeight-margin*2)
    const available=Math.min(viewportSpace,(down?below:above)||viewportSpace)
    popup.style.maxHeight=available+'px'
    popup.style.setProperty('--oe-inline-popup-max-height',available+'px')
    popup.style.overflow=naturalHeight>available||popup.scrollWidth>maxWidth?'auto':''
    const bounds=popup.getBoundingClientRect()
    popup.style.left=Math.max(margin,Math.min(left,viewportWidth-bounds.width-margin))+'px'
    const positionTop=down?bottom+gap:top-bounds.height-gap
    popup.style.top=Math.max(margin,Math.min(positionTop,viewportHeight-bounds.height-margin))+'px'
  }

  #hide(){
    // Retire this presentation before any teardown that can invoke
    // author-defined code (abort listeners, custom-element disconnect hooks,
    // or popup cleanup). A successor must keep its newly acquired ownership.
    const controller=this.#positionController
    const observer=this.#observer
    const outside=this.#outside
    const popup=this.#popup
    const cleanup=this.#cleanup
    this.#presentation=null
    this.#positionController=null
    this.#observer=null
    this.#outside=null
    this.#popup=null
    this.#anchor=null
    this.#measureAnchor=null
    this.#cleanup=null
    this.#naturalHeight=0
    // Teardown steps are independent. A failing DOM observer or listener
    // removal must not strand the owned surface or skip plugin cleanup.
    /** @param {()=>void} operation */
    const release=operation=>{
      try{operation()}
      catch(error){
        try{console.warn('[InlinePopupHost] Popup teardown failed:',error)}catch{}
      }
    }
    release(()=>controller?.abort())
    release(()=>observer?.disconnect())
    if(outside)release(()=>this.#document.removeEventListener('mousedown',outside,true))
    // DOM nodes are not permanently owned by their creator. If application
    // code reparented this transient surface, do not delete its new owner's DOM.
    if(popup?.parentNode===this.#root)release(()=>popup.remove())
    release(()=>this.#runCleanup(cleanup))
  }

  #runCleanup(cleanup){
    if(typeof cleanup!=='function')return
    this.#observe(()=>invokeObserver(()=>synchronousResult(cleanup()),[],error=>console.error('Inline popup cleanup failed',error)))
  }
}
