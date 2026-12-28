const handlers = {}

module.exports = router => {
  router.route('/err').get(handlers.missing) // express throws an error for a handler that is not a function
}
