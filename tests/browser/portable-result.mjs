// The fixture owns expected browser exceptions and its terminal verdict.
// A missing/empty result or an accidentally empty filtered suite is not a pass.
export function validatePortableResult(status, summary) {
  if (status !== 'pass') throw new Error('Fixture did not report pass')
  if (typeof summary !== 'string' || !summary.trim() || summary.trim() === 'running') {
    throw new Error('Fixture returned no completed result')
  }
  let value
  try { value = JSON.parse(summary) } catch { return }
  if (Array.isArray(value)) {
    if (!value.length) throw new Error('Fixture ran zero cases')
    if (value.some(item => item && typeof item === 'object' && 'status' in item && item.status !== 'PASS')) {
      throw new Error('Fixture result contains a failing case')
    }
  } else if (value && typeof value === 'object' && value.correct === false) {
    throw new Error('Harness contract failed')
  }
}
