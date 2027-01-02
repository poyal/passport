package main

// #cgo darwin LDFLAGS: -framework UniformTypeIdentifiers
import "C"

import "os/exec"

func configurePipeProcess(cmd *exec.Cmd) {}
