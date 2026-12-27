package main

import (
	"os"

	"github.com/d0kur0/Yoru/internal/ctl"
)

func main() { os.Exit(ctl.Run(os.Args[1:], os.Stdout, os.Stderr)) }
