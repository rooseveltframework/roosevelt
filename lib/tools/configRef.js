// marks a config value as one to be worked out from the finished params, such as a path that depends on the publicFolder param
const REF = Symbol('rooseveltConfigRef')

// a ref is an object because some params can be functions themselves
function ref (resolver) {
  if (typeof resolver !== 'function') throw new Error('`ref` takes a function that receives the resolved params and returns the value you want')
  return { [REF]: resolver }
}

ref.isRef = value => typeof value?.[REF] === 'function'
ref.resolve = (value, params) => value[REF](params)

module.exports = ref
