"""Policy-brief print mockup: closed briefs carrying the site's painted covers,
on a warm table, rendered with Cycles. Usage:
  VARIANT=pair|series python3 mockup.py OUT.png COVER [COVER ...]
"""
import sys, math
import bpy
from mathutils import Vector

out = sys.argv[1]; variant = __import__('os').environ.get('VARIANT', 'pair')
W, H = 0.210, 0.297   # A4 in metres

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'
sc.cycles.device = 'CPU'
sc.cycles.samples = int(__import__("os").environ.get("SAMPLES", 96))
sc.cycles.use_denoising = True
sc.render.resolution_x, sc.render.resolution_y = int(__import__("os").environ.get("RX", 2000)), int(__import__("os").environ.get("RX", 2000))*3//4
sc.render.film_transparent = False
sc.view_settings.view_transform = 'Standard'
sc.view_settings.look = 'None'
sc.view_settings.exposure = 0.0

# world: soft warm ambience
world = bpy.data.worlds.new('w'); sc.world = world; world.use_nodes = True
bg = world.node_tree.nodes['Background']; bg.inputs[0].default_value = (0.93, 0.89, 0.83, 1); bg.inputs[1].default_value = float(__import__("os").environ.get("AMB", 0.25))


def img_mat(name, path, rough=0.5, coat=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; bsdf = nt.nodes['Principled BSDF']
    tex = nt.nodes.new('ShaderNodeTexImage'); tex.image = bpy.data.images.load(path)
    tex.interpolation = 'Cubic'
    nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = rough
    if coat:
        bsdf.inputs['Coat Weight'].default_value = coat
        bsdf.inputs['Coat Roughness'].default_value = 0.25
    return m


def flat_mat(name, rgb, rough=0.6):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*rgb, 1); b.inputs['Roughness'].default_value = rough
    return m


# table: warm taupe with a faint grain
tbl = bpy.data.materials.new('table'); tbl.use_nodes = True
nt = tbl.node_tree; b = nt.nodes['Principled BSDF']
noise = nt.nodes.new('ShaderNodeTexNoise'); noise.inputs['Scale'].default_value = 900; noise.inputs['Detail'].default_value = 2
ramp = nt.nodes.new('ShaderNodeValToRGB')
ramp.color_ramp.elements[0].color = (0.50, 0.44, 0.37, 1); ramp.color_ramp.elements[1].color = (0.55, 0.49, 0.41, 1)
nt.links.new(noise.outputs['Fac'], ramp.inputs['Fac']); nt.links.new(ramp.outputs['Color'], b.inputs['Base Color'])
b.inputs['Roughness'].default_value = 0.85
bpy.ops.mesh.primitive_plane_add(size=3); bpy.context.object.data.materials.append(tbl)

paper_edge = flat_mat('edge', (0.92, 0.91, 0.88), 0.8)


def closed_brief(cover, x, y, z, rot, thick=0.0028):
    """A stapled brief: a thin white block with the painted cover on top."""
    bpy.ops.mesh.primitive_cube_add(size=1)
    blk = bpy.context.object; blk.scale = (W, H, thick); blk.location = (x, y, z + thick / 2)
    blk.rotation_euler = (0, 0, math.radians(rot)); blk.data.materials.append(paper_edge)
    bpy.ops.mesh.primitive_plane_add(size=1)
    top = bpy.context.object; top.scale = (W, H, 1); top.location = (x, y, z + thick + 0.0002)
    top.rotation_euler = (0, 0, math.radians(rot)); top.data.materials.append(img_mat('cov' + cover, cover, 0.32, 0.35))
    return z + thick + 0.0002


def page(path, side, cx, cy, rot, lift):
    """One page of the open spread, bending up out of the spine and settling flat."""
    nx, ny = 64, 2
    verts, faces, uvs = [], [], []
    for j in range(ny + 1):
        for i in range(nx + 1):
            u = i / nx                       # 0 at spine, 1 at outer edge
            d = u * W
            z = lift + 0.016 * (1 - math.exp(-u / 0.05)) * (1 - 0.55 * u)
            # pages shorten a touch where they arch
            px = side * (d - 0.004 * (1 - math.exp(-u / 0.05)))
            verts.append((px, (j / ny - 0.5) * H, z))
            uvs.append((u if side > 0 else 1 - u, j / ny))
    for j in range(ny):
        for i in range(nx):
            a = j * (nx + 1) + i
            f = (a, a + 1, a + nx + 2, a + nx + 1)
            faces.append(f if side > 0 else f[::-1])
    me = bpy.data.meshes.new('pg'); me.from_pydata(verts, [], faces); me.update()
    uvl = me.uv_layers.new()
    for poly in me.polygons:
        for li in poly.loop_indices:
            uvl.data[li].uv = uvs[me.loops[li].vertex_index]
    for p in me.polygons: p.use_smooth = True
    ob = bpy.data.objects.new('pg', me); bpy.context.collection.objects.link(ob)
    ob.location = (cx, cy, 0); ob.rotation_euler = (0, 0, math.radians(rot))
    ob.data.materials.append(img_mat('p' + path, path, 0.62))
    sol = ob.modifiers.new('s', 'SOLIDIFY'); sol.thickness = 0.0004
    return ob


covers = sys.argv[2:]

if variant == 'pair':
    # two briefs, one resting on the other
    z = closed_brief(covers[1], 0.075, 0.03, 0, 11)
    closed_brief(covers[0], -0.06, -0.01, z, -5)
    target = Vector((0.005, 0.0, 0.0)); cam_loc = Vector((0.0, -0.50, 0.62)); lens = 50
else:
    # the series: covers scattered in a loose row of overlapping briefs
    spots = [(-0.30, 0.10, 8), (-0.09, 0.13, -4), (0.13, 0.11, 6), (0.33, 0.10, -7),
             (-0.11, -0.17, -6), (0.12, -0.15, 3)]
    z = 0
    for k, c in enumerate(covers):
        x, y, r = spots[k]
        closed_brief(c, x, y, k * 0.0031, r)
    target = Vector((0.015, -0.03, 0.0)); cam_loc = Vector((0.0, -0.78, 1.02)); lens = 50

# camera
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); bpy.context.collection.objects.link(cam)
cam.location = cam_loc; cam.data.lens = lens
cam.rotation_euler = (target - cam_loc).to_track_quat('-Z', 'Y').to_euler(); sc.camera = cam

# key light: big soft area light from the upper left, like a window
key = bpy.data.objects.new('key', bpy.data.lights.new('key', 'AREA')); bpy.context.collection.objects.link(key)
key.data.energy = float(__import__("os").environ.get("KEY", 30)); key.data.size = 1.2; key.data.color = (1.0, 0.97, 0.92)
key.location = (-0.9, 0.7, 1.3); key.rotation_euler = (Vector((0, 0, 0)) - key.location).to_track_quat('-Z', 'Y').to_euler()

sc.render.filepath = out
bpy.ops.render.render(write_still=True)
