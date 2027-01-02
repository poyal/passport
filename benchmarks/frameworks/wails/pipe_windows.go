package main

import (
	"os/exec"
	"syscall"
)

func configurePipeProcess(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x08000000}
}
