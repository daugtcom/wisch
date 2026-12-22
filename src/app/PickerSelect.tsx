import { Select } from '@base-ui/react/select'
import { CheckIcon, ChevronDown } from './icons'
import './styles/select.css'

interface PickerSelectProps<T extends string> {
  id?: string
  'aria-label'?: string
  'data-field'?: string
  className?: string
  disabled?: boolean
  value: T
  items: { value: T; label: string; optionLabel?: string }[]
  onChange: (value: T) => void
}

export function PickerSelect<T extends string>({
  value,
  items,
  onChange,
  disabled,
  className = '',
  ...trigger
}: PickerSelectProps<T>) {
  return (
    <Select.Root<T>
      items={items}
      value={value}
      disabled={disabled}
      onValueChange={next => {
        if (next !== null) onChange(next)
      }}
    >
      <Select.Trigger {...trigger} className={`picker-select select-trigger ${className}`}>
        <Select.Value className="select-value" />
        <Select.Icon className="select-chevron"><ChevronDown /></Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner className="positioner select-positioner" alignItemWithTrigger={false} sideOffset={4}>
          <Select.Popup className="menu select-popup">
            {items.map(item => (
              <Select.Item className="menu-item select-option" key={item.value} value={item.value}>
                <Select.ItemText>{item.optionLabel ?? item.label}</Select.ItemText>
                <Select.ItemIndicator><CheckIcon /></Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  )
}
