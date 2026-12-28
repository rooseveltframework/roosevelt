module.exports = router => {
  router.route('/serverError').get(() => {
    throw new Error('creating Internal Server error 500')
  })
}
