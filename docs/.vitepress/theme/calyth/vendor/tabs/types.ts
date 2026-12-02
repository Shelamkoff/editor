import type { Component } from 'vue'
import type { FieldSize } from '../types'

export type TabsVariant = 'underline' | 'pill' | 'segmented' | 'segmented-flush'
export interface TabItem {
  value: string
  label: string
  disabled?: boolean
  icon?: Component
}
export interface TabsProps {
  items: readonly TabItem[]
  label: string
  variant?: TabsVariant
  size?: FieldSize
  fullWidth?: boolean
  animateContent?: boolean
}
