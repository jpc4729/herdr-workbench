"""The rules, skills, roles and plugins that a session loads.

build        build <root>/setup, which each session of Workbench loads
profile      what the user chose: <root>/setup.json, and the files of their profile folder
content      the skills, roles and rules, from this install and the profile
frontmatter  the lines between --- at the top of each of them
templates    a command of Herdr Core for each worker and reviewer
files        write the files and links of a setup
current      whether a setup still fits what it was built from
starts       what each tool gets of it at a start

listing      what a session loads and where each part comes from, for the panel
parts        these parts in groups, by the place that they come from
readers      what each tool reads from its own folder, the shared folders and the folder of the session
"""
