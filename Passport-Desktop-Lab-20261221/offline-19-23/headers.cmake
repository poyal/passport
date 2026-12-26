# Only enough configuration for the Windows display-control public types.
set(WINPR_HAVE_INTTYPES_H ON)
set(WINPR_HAVE_STDBOOL_H ON)
set(WINPR_HAVE_FCNTL_H ON)
configure_file("${SRC}/winpr/include/config/config.h.in" "${OUT}/winpr/config.h")
configure_file("${SRC}/include/config/config.h.in" "${OUT}/freerdp/config.h")
