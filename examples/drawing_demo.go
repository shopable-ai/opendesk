package main

import (
	"image"
	"image/color"
	"image/png"
	"os"

	"clawdesk/automation"
)

func main() {
	// Create a canvas
	img := image.NewRGBA(image.Rect(0, 0, 800, 600))

	// Create drawer
	d := automation.NewDrawer(img)

	// Fill background
	d.WithFill(color.RGBA{240, 240, 240, 255}).FillRect(0, 0, 800, 600)

	// Draw title
	d.WithStroke(color.RGBA{0, 0, 0, 255}).
		Text(20, 40, "Drawing System Demo - testMonkey-go")

	// Draw basic shapes
	d.WithStroke(color.RGBA{255, 0, 0, 255}).WithThickness(2).
		Rect(50, 80, 200, 150)

	d.WithFill(color.RGBA{0, 255, 0, 128}).
		FillRect(300, 80, 200, 150)

	d.WithStroke(color.RGBA{0, 0, 255, 255}).WithThickness(3).
		Circle(650, 155, 75)

	// Draw lines
	d.WithStroke(color.RGBA{255, 128, 0, 255}).WithThickness(2).
		Line(50, 280, 750, 280)

	d.DashedLine(50, 320, 750, 320, []int{10, 5})

	// Draw arrow
	d.WithStroke(color.RGBA{128, 0, 128, 255}).WithThickness(2).
		Arrow(50, 360, 300, 360, 15)

	// Draw polygon
	triangle := [][2]int{
		{400, 280},
		{500, 380},
		{300, 380},
	}
	d.WithStroke(color.RGBA{255, 0, 255, 255}).WithThickness(2).
		Polygon(triangle, false)

	// Draw filled polygon
	pentagon := [][2]int{
		{650, 280},
		{720, 310},
		{690, 380},
		{610, 380},
		{580, 310},
	}
	d.WithFill(color.RGBA{255, 200, 0, 200}).
		Polygon(pentagon, true)

	// Draw annotation
	d.WithStroke(color.RGBA{0, 128, 255, 255}).
		WithFill(color.RGBA{255, 255, 255, 220}).
		Annotation(50, 420, 200, 80, "Annotation Box")

	// Draw crosshair
	d.WithStroke(color.RGBA{255, 0, 0, 255}).
		CrossHair(400, 480, 20)

	// Draw rounded rectangle
	d.WithStroke(color.RGBA{0, 128, 0, 255}).WithThickness(2).
		RoundedRect(500, 420, 250, 80, 15)

	// Draw legend
	legend := []automation.LegendItem{
		{Color: color.RGBA{255, 0, 0, 255}, Label: "Red - Rectangles"},
		{Color: color.RGBA{0, 255, 0, 255}, Label: "Green - Filled"},
		{Color: color.RGBA{0, 0, 255, 255}, Label: "Blue - Circles"},
		{Color: color.RGBA{255, 128, 0, 255}, Label: "Orange - Lines"},
	}
	d.Legend(50, 520, legend)

	// Save image
	f, err := os.Create("drawing_demo.png")
	if err != nil {
		panic(err)
	}
	defer f.Close()

	if err := png.Encode(f, img); err != nil {
		panic(err)
	}

	println("✅ Drawing demo saved to drawing_demo.png")
}
